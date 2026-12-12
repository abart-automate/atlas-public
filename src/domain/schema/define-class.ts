/**
 * The class engine: classes are built by composing versioned shared groups and extra fields, with
 * per-field overrides. Compose, never inherit: a class that must diverge permanently copies a group
 * deliberately rather than bending it.
 *
 * @packageDocumentation
 */
import { definitionProblems } from '../fields/check-definition.ts';
import type { FieldCondition, FieldDefinition, GroupField } from '../fields/field-definition.ts';
import { conditionProblems } from './conditions.ts';
import { fieldPath } from '../fields/field-type-registry.ts';
import { TOMBSTONE_PATH } from '../record-envelope.ts';

/** The top-level field ID user attribute values appear under; no class field may use it. */
export const RESERVED_FIELD_ID = 'userData';

/** A versioned list of fields that several classes share, such as `identity`. */
export interface SharedGroup {
  readonly id: string;
  /** Header of the form section the group's fields appear in. */
  readonly label: string;
  /** Bumped on every change, so each change is tested against every class that uses the group. */
  readonly version: number;
  readonly fields: readonly FieldDefinition[];
}

/** What a class may change about a field it takes from a group. The field's ID and type are fixed. */
export type FieldOverride = Partial<
  Pick<FieldDefinition, 'label' | 'hidden' | 'required' | 'minCount' | 'help' | 'proposed'>
> & {
  /** References only: whether more than one record may be linked. */
  readonly multiple?: boolean;
};

/** A shared group's fields placed directly in the enclosing level. */
export interface Inclusion {
  readonly kind: 'include';
  readonly group: SharedGroup;
  /** Only these field IDs of the group, in the group's order (e.g. a placement subset). */
  readonly only?: readonly string[];
  /** A condition put on every included field, such as Card ports for some card types only. */
  readonly when?: FieldCondition;
}

/** A group field of the class, built from parts. */
export interface Nesting {
  readonly kind: 'nest';
  readonly id: string;
  readonly label: string;
  readonly parts: readonly Part[];
  readonly required?: boolean;
  readonly when?: FieldCondition;
}

/** One part of a class or nested group: a field, a shared group's fields, or a nested group. */
export type Part = FieldDefinition | Inclusion | Nesting;

/** Places a shared group's fields here, optionally only some of them. */
export function include(
  group: SharedGroup,
  only?: readonly string[],
  when?: FieldCondition,
): Inclusion {
  return {
    kind: 'include',
    group,
    ...(only === undefined ? {} : { only }),
    ...(when === undefined ? {} : { when }),
  };
}

/** Builds a group field from parts, such as `input` from `electricalRating` plus `wiring`. */
export function nest(
  id: string,
  label: string,
  parts: readonly Part[],
  options: { readonly required?: boolean; readonly when?: FieldCondition } = {},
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

/**
 * One collapsible section of a record's form, with its own completion: a shared group the class
 * includes, a nested group, or the class's own loose fields ({@link DETAILS_SECTION}).
 */
export interface Section {
  readonly id: string;
  readonly label: string;
  /** IDs of the top-level fields in the section, in class order. */
  readonly fieldIds: readonly string[];
}

/** The section holding fields a class adds directly rather than through a group. */
export const DETAILS_SECTION = { id: 'details', label: 'Details' } as const;

/** A built class: its fields, plus the shared groups (and versions) it was built from. */
export interface ClassDefinition {
  readonly id: string;
  readonly label: string;
  readonly version: number;
  readonly fields: readonly FieldDefinition[];
  /** Shared group ID → version used. */
  readonly groups: Readonly<Record<string, number>>;
  /** The form's sections in order. Every top-level field is in exactly one. */
  readonly sections: readonly Section[];
}

/** Thrown when a class definition is unsound; lists every problem found. */
export class ClassDefinitionError extends Error {
  /** ID of the class that failed. */
  readonly classId: string;
  /** Every problem found. */
  readonly problems: readonly string[];

  constructor(classId: string, problems: readonly string[]) {
    super(`Class "${classId}" is not sound:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'ClassDefinitionError';
    this.classId = classId;
    this.problems = problems;
  }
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
          ...(part.when === undefined ? {} : { when: part.when }),
        };
        return [group];
      }
      const { group, only, when } = part;
      const used = groups[group.id];
      if (used !== undefined && used !== group.version) {
        problems.push(
          `group "${group.id}" is used at versions ${String(used)} and ${String(group.version)}`,
        );
      }
      groups[group.id] = group.version;
      for (const id of only ?? []) {
        if (!group.fields.some((field) => field.id === id)) {
          problems.push(`group "${group.id}" has no field "${id}"`);
        }
      }
      const picked = group.fields.filter((field) => only?.includes(field.id) ?? true);
      return when === undefined ? picked : picked.map((field) => ({ ...field, when }));
    });

  /** Applies the overrides, removing each one used from `pending`. */
  const pending = new Map(Object.entries(spec.overrides ?? {}));
  const applyOverrides = (fields: readonly FieldDefinition[], parent: string): FieldDefinition[] =>
    fields.map((field) => {
      const path = fieldPath(parent, field.id);
      const override = pending.get(path);
      pending.delete(path);
      if (override?.multiple !== undefined && field.type !== 'reference') {
        problems.push(`override "${path}" sets multiple, but the field is not a reference`);
      }
      const changed = { ...field, ...override } as FieldDefinition;
      return changed.type === 'group'
        ? { ...changed, fields: applyOverrides(changed.fields, path) }
        : changed;
    });

  const fields = applyOverrides(resolve(spec.parts), '');
  for (const path of pending.keys()) problems.push(`override "${path}" matches no field`);

  const ids = fields.map((field) => field.id);
  if (ids.includes(RESERVED_FIELD_ID)) {
    problems.push(`field ID "${RESERVED_FIELD_ID}" is reserved for user attributes`);
  }
  if (ids.includes(TOMBSTONE_PATH)) {
    problems.push(`field ID "${TOMBSTONE_PATH}" is reserved for the tombstone`);
  }
  for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index))) {
    problems.push(`duplicate field "${id}"`);
  }
  problems.push(...fields.flatMap((field) => definitionProblems(field)));
  problems.push(...conditionProblems(fields));
  if (!Number.isInteger(spec.version) || spec.version < 1) {
    problems.push('version must be a whole number, 1 or more');
  }

  const sections = sectionsOf(spec.parts, problems);

  if (problems.length > 0) throw new ClassDefinitionError(spec.id, problems);
  return { id: spec.id, label: spec.label, version: spec.version, fields, groups, sections };
}

/**
 * The sections of a class built from `parts`, in order of first appearance. A shared group
 * included twice (with different `only` lists) is one section. A section ID that two different
 * sources would use (a nested group named like a shared group) is reported in `problems`.
 */
function sectionsOf(parts: readonly Part[], problems: string[]): Section[] {
  const sections = new Map<string, { source: string; label: string; fieldIds: string[] }>();
  for (const part of parts) {
    const [id, label, source, fieldIds] =
      'type' in part
        ? [DETAILS_SECTION.id, DETAILS_SECTION.label, 'details', [part.id]]
        : part.kind === 'nest'
          ? [part.id, part.label, `nest ${part.id}`, [part.id]]
          : [
              part.group.id,
              part.group.label,
              `group ${part.group.id}`,
              part.group.fields
                .filter((field) => part.only?.includes(field.id) ?? true)
                .map((field) => field.id),
            ];
    const section = sections.get(id);
    if (section === undefined) sections.set(id, { source, label, fieldIds: [...fieldIds] });
    else if (section.source === source) section.fieldIds.push(...fieldIds);
    else problems.push(`section "${id}" would hold both ${section.source} and ${source}`);
  }
  return [...sections].flatMap(([id, { label, fieldIds }]) =>
    fieldIds.length === 0 ? [] : [{ id, label, fieldIds }],
  );
}
