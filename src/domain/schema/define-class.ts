/**
 * The class engine: classes are built by composing versioned shared groups and extra fields, with
 * per-field overrides. Compose, never inherit: a class that must diverge permanently copies a group
 * deliberately rather than bending it.
 *
 * @packageDocumentation
 */
import { definitionProblems } from '../fields/check-definition.ts';
import type { FieldDefinition, GroupField } from '../fields/field-definition.ts';
import { fieldPath } from '../fields/field-type-registry.ts';

/** A versioned list of fields that several classes share, such as `identity`. */
export interface SharedGroup {
  readonly id: string;
  /** Bumped on every change, so each change is tested against every class that uses the group. */
  readonly version: number;
  readonly fields: readonly FieldDefinition[];
}

/** What a class may change about a field it takes from a group. The field's ID and type are fixed. */
export type FieldOverride = Partial<
  Pick<FieldDefinition, 'label' | 'hidden' | 'required' | 'minCount' | 'help'>
>;

/** A shared group's fields placed directly in the enclosing level. */
export interface Inclusion {
  readonly kind: 'include';
  readonly group: SharedGroup;
  /** Only these field IDs of the group, in the group's order (e.g. a placement subset). */
  readonly only?: readonly string[];
}

/** A group field of the class, built from parts. */
export interface Nesting {
  readonly kind: 'nest';
  readonly id: string;
  readonly label: string;
  readonly parts: readonly Part[];
  readonly required?: boolean;
}

/** One part of a class or nested group: a field, a shared group's fields, or a nested group. */
export type Part = FieldDefinition | Inclusion | Nesting;

/** Places a shared group's fields here, optionally only some of them. */
export function include(group: SharedGroup, only?: readonly string[]): Inclusion {
  return only === undefined ? { kind: 'include', group } : { kind: 'include', group, only };
}

/** Builds a group field from parts, such as `input` from `electricalRating` plus `wiring`. */
export function nest(
  id: string,
  label: string,
  parts: readonly Part[],
  options: { readonly required?: boolean } = {},
): Nesting {
  return { kind: 'nest', id, label, parts, ...options };
}

/** What `defineClass` is given. */
export interface ClassSpec {
  /** Permanent class ID, such as `panel`. */
  readonly id: string;
  readonly label: string;
  /** Version of the class definition; bumped on structural change, with a data migration. */
  readonly version: number;
  readonly parts: readonly Part[];
  /** Per-field changes keyed by field path, such as `nameplate.amperage`. */
  readonly overrides?: Readonly<Record<string, FieldOverride>>;
}

/** A built class: its fields, plus the shared groups (and versions) it was built from. */
export interface ClassDefinition {
  readonly id: string;
  readonly label: string;
  readonly version: number;
  readonly fields: readonly FieldDefinition[];
  /** Shared group ID → version used. */
  readonly groups: Readonly<Record<string, number>>;
}

/** Thrown when a class definition is unsound; lists every problem found. */
export class ClassDefinitionError extends Error {
  constructor(
    readonly classId: string,
    readonly problems: readonly string[],
  ) {
    super(`Class "${classId}" is not sound:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'ClassDefinitionError';
  }
}

/**
 * Calls `visit` for every field in `fields` and inside their groups, parents first.
 *
 * @param parent - path of the enclosing group, `''` at the top level
 */
export function walkFields(
  fields: readonly FieldDefinition[],
  visit: (path: string, field: FieldDefinition) => void,
  parent = '',
): void {
  for (const field of fields) {
    const path = fieldPath(parent, field.id);
    visit(path, field);
    if (field.type === 'group') walkFields(field.fields, visit, path);
  }
}

/** The field at `path` (such as `input.voltage`), or `undefined`. */
export function findField(
  fields: readonly FieldDefinition[],
  path: string,
): FieldDefinition | undefined {
  let found: FieldDefinition | undefined;
  walkFields(fields, (p, field) => {
    if (p === path) found = field;
  });
  return found;
}

/** Builds and checks a class. Throws a {@link ClassDefinitionError} listing every problem. */
export function defineClass(spec: ClassSpec): ClassDefinition {
  const problems: string[] = [];
  const groups: Record<string, number> = {};

  /** Resolves parts to fields, recording groups used and problems with `only`. */
  const resolve = (parts: readonly Part[]): FieldDefinition[] =>
    parts.flatMap((part): FieldDefinition[] => {
      if ('type' in part) return [part];
      if (part.kind === 'nest') {
        const group: GroupField = {
          id: part.id,
          type: 'group',
          label: part.label,
          required: part.required ?? false,
          hidden: false,
          fields: resolve(part.parts),
        };
        return [group];
      }
      const { group, only } = part;
      const used = groups[group.id];
      if (used !== undefined && used !== group.version) {
        problems.push(
          `group "${group.id}" is used at versions ${String(used)} and ${String(group.version)}`,
        );
      }
      groups[group.id] = group.version;
      if (only === undefined) return [...group.fields];
      for (const id of only) {
        if (!group.fields.some((field) => field.id === id)) {
          problems.push(`group "${group.id}" has no field "${id}"`);
        }
      }
      return group.fields.filter((field) => only.includes(field.id));
    });

  /** Applies the overrides, removing each one used from `pending`. */
  const pending = new Map(Object.entries(spec.overrides ?? {}));
  const applyOverrides = (fields: readonly FieldDefinition[], parent: string): FieldDefinition[] =>
    fields.map((field) => {
      const path = fieldPath(parent, field.id);
      const override = pending.get(path);
      pending.delete(path);
      const changed = { ...field, ...override };
      return changed.type === 'group'
        ? { ...changed, fields: applyOverrides(changed.fields, path) }
        : changed;
    });

  const fields = applyOverrides(resolve(spec.parts), '');
  for (const path of pending.keys()) problems.push(`override "${path}" matches no field`);

  const ids = fields.map((field) => field.id);
  for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index))) {
    problems.push(`duplicate field "${id}"`);
  }
  problems.push(...fields.flatMap((field) => definitionProblems(field)));
  if (!Number.isInteger(spec.version) || spec.version < 1) {
    problems.push('version must be a whole number, 1 or more');
  }

  if (problems.length > 0) throw new ClassDefinitionError(spec.id, problems);
  return { id: spec.id, label: spec.label, version: spec.version, fields, groups };
}
