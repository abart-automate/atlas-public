/**
 * The record validator: checks a record's data against its class definition. Errors are values a
 * record must not hold (wrong type, unknown field, a link to a record of the wrong class); warnings
 * are allowed but worth a look (a link cycle, a Panel outside the chosen Area).
 *
 * Missing required values are not reported here: records may be saved incomplete, and completion
 * reports what is missing.
 *
 * @packageDocumentation
 */
import type { FieldDefinition, ReferenceField } from '../fields/field-definition.ts';
import { fieldPath, valueSchemaOf, type ValidationContext } from '../fields/field-type-registry.ts';
import { applicableFields, valueAtPath } from '../schema/conditions.ts';
import { sameValue } from '../schema/field-change.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';
import { formatWarnings, networkWarnings, type NetworkFacts } from './network-checks.ts';

/** One problem, at a field path such as `ports.0.params.ipAddress` (`''` for the whole record). */
export interface RecordIssue {
  readonly path: string;
  readonly message: string;
}

/** The result of validating a record. A record with no errors may be saved. */
export interface RecordValidation {
  readonly errors: readonly RecordIssue[];
  readonly warnings: readonly RecordIssue[];
}

/** Another record, as far as validation needs to know it. */
export interface LinkedRecord {
  readonly classId: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/** What validation may know beyond the record itself. Every member is optional. */
export interface RecordValidationContext extends ValidationContext {
  /**
   * Another record by ID, or `undefined` when it is not known. Without it, links are checked only
   * for their shape.
   */
  readonly lookup?: (id: string) => LinkedRecord | undefined;
  /**
   * The Network with this ID: its protocol, settings and ports, or `undefined` when it is not
   * known or has no protocol. Without it, ports are not checked against their Networks.
   */
  readonly networkOf?: (networkId: string) => NetworkFacts | undefined;
}

/** The record being validated. */
export interface RecordToValidate {
  readonly id: string;
  readonly data: unknown;
}

/** Validates `record` against `definition`. */
export function validateRecord(
  definition: ClassDefinition,
  record: RecordToValidate,
  context: RecordValidationContext = {},
): RecordValidation {
  const errors: RecordIssue[] = [];
  const warnings: RecordIssue[] = [];
  if (!isObject(record.data)) {
    return { errors: [{ path: '', message: 'Record data must be an object' }], warnings };
  }
  const data = record.data;
  checkValues(
    definition.fields,
    applicableFields(definition.fields, data),
    data,
    '',
    context,
    errors,
  );
  if (context.lookup !== undefined) {
    checkLinks(definition, record.id, data, context.lookup, errors, warnings);
  }
  warnings.push(...formatWarnings(definition.fields, data));
  if (context.networkOf !== undefined) {
    warnings.push(...networkWarnings(definition, record.id, data, context.networkOf));
  }
  return { errors, warnings };
}

/**
 * An error for each `fixed` field of `definition` that held a value in `before` and holds a
 * different one, or none, in `after`: an edit may not change it (DECISIONS › Fixed protocol).
 */
export function fixedFieldIssues(
  definition: ClassDefinition,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): RecordIssue[] {
  const issues: RecordIssue[] = [];
  walkFields(definition.fields, (path, field) => {
    if (field.fixed !== true) return;
    const was = valueAtPath(before, path);
    if (was !== undefined && !sameValue(was, valueAtPath(after, path))) {
      issues.push({ path, message: 'Cannot be changed once set' });
    }
  });
  return issues;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks each value against its field's rules. `all` gives the keys a record may hold; `applicable`
 * the ones that are checked. A value kept for a field that does not apply (Card `ioType` after the
 * type changes to network) is left alone, so switching back restores it.
 */
function checkValues(
  all: readonly FieldDefinition[],
  applicable: readonly FieldDefinition[],
  data: Readonly<Record<string, unknown>>,
  parent: string,
  context: ValidationContext,
  errors: RecordIssue[],
): void {
  const known = new Set(all.map((field) => field.id));
  for (const key of Object.keys(data)) {
    if (!known.has(key)) errors.push({ path: fieldPath(parent, key), message: 'Unknown field' });
  }
  for (const field of applicable) {
    const path = fieldPath(parent, field.id);
    const value = data[field.id];
    if (value === undefined) continue;
    if (field.type === 'group') {
      const full = all.find((candidate) => candidate.id === field.id);
      if (!isObject(value)) errors.push({ path, message: 'Expected a group of values' });
      else if (full?.type === 'group') {
        checkValues(full.fields, field.fields, value, path, context, errors);
      }
      continue;
    }
    for (const issue of valueSchemaOf(field, context).safeParse(value).error?.issues ?? []) {
      errors.push({ path: [path, ...issue.path.map(String)].join('.'), message: issue.message });
    }
  }
}

/** The IDs held by the reference at `path` in `data`, or none. */
function linkedIds(data: Readonly<Record<string, unknown>>, path: string): readonly string[] {
  const value = valueAtPath(data, path);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

/** Checks every applicable reference against the records it links to. */
function checkLinks(
  definition: ClassDefinition,
  recordId: string,
  data: Readonly<Record<string, unknown>>,
  lookup: (id: string) => LinkedRecord | undefined,
  errors: RecordIssue[],
  warnings: RecordIssue[],
): void {
  walkFields(applicableFields(definition.fields, data), (path, field) => {
    if (field.type !== 'reference') return;
    for (const id of linkedIds(data, path)) {
      const linked = id === recordId ? { classId: definition.id, data } : lookup(id);
      if (linked === undefined) {
        warnings.push({ path, message: `Linked record ${id} was not found` });
      } else if (linked.classId !== field.target) {
        errors.push({ path, message: `Links to a ${linked.classId}, not a ${field.target}` });
      } else if (field.dependsOn !== undefined) {
        checkFilter(path, field.dependsOn, data, linked, warnings);
      }
    }
    if (field.target === definition.id && reachesItself(recordId, path, data, field, lookup)) {
      warnings.push({ path, message: 'Links form a cycle back to this record' });
    }
  });
}

/**
 * A link filtered by another (Panel by Area) should point at a record that the filter allows: one
 * whose own `dependsOn` value shares an ID with this record's. Either side left empty is fine.
 */
function checkFilter(
  path: string,
  dependsOn: string,
  data: Readonly<Record<string, unknown>>,
  linked: LinkedRecord,
  warnings: RecordIssue[],
): void {
  if (!filterAllows(dependsOn, data, linked.data)) {
    warnings.push({ path, message: `Not in the chosen ${dependsOn}` });
  }
}

/**
 * Whether a link filtered by `dependsOn` (Panel by Area) may point at a record holding
 * `linkedData`, from a record holding `data`: their `dependsOn` values share an ID, or either is
 * empty. The one rule for the warning and for the options a picker offers.
 */
export function filterAllows(
  dependsOn: string,
  data: Readonly<Record<string, unknown>>,
  linkedData: Readonly<Record<string, unknown>>,
): boolean {
  const chosen = linkedIds(data, dependsOn);
  const theirs = linkedIds(linkedData, dependsOn);
  return chosen.length === 0 || theirs.length === 0 || theirs.some((id) => chosen.includes(id));
}

/** Whether following `field` from this record (Area → parent area → …) comes back to it. */
function reachesItself(
  recordId: string,
  path: string,
  data: Readonly<Record<string, unknown>>,
  field: ReferenceField,
  lookup: (id: string) => LinkedRecord | undefined,
): boolean {
  const seen = new Set<string>();
  const queue = [...linkedIds(data, path)];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (id === recordId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const linked = lookup(id);
    if (linked?.classId === field.target) queue.push(...linkedIds(linked.data, path));
  }
  return false;
}
