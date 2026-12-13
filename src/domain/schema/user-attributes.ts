/**
 * User attributes: fields users add to a class in Settings, such as "Asset tag" on every Device.
 * Their values live in the record's `userData`, apart from core data.
 *
 * A class's attributes join its definition as one group at the reserved path `userData`, shown as
 * the "Custom fields" section. Validation, required overrides (keyed `classId.userData.<id>`),
 * completion and export then treat them exactly like core fields, through the same field-type
 * registry. Attributes are never links.
 *
 * @packageDocumentation
 */
import { z } from 'zod';
import { definitionProblems } from '../fields/check-definition.ts';
import {
  SIMPLE_FIELD_TYPES,
  type FieldDefinition,
  type GroupField,
  type SimpleFieldDefinition,
} from '../fields/field-definition.ts';
import { RESERVED_FIELD_ID, type ClassDefinition } from './define-class.ts';

/** The reserved top-level field ID, and record key, of user attribute values. */
export const USER_DATA = RESERVED_FIELD_ID;

/** The form section user attributes appear in. */
export const USER_DATA_SECTION = { id: USER_DATA, label: 'Custom fields' } as const;

/** The field types a user attribute may use: the simple types, and tables of them. No dates. */
export const USER_ATTRIBUTE_TYPES = [...SIMPLE_FIELD_TYPES, 'table'] as const;

const common = {
  /** Permanent ID, camelCase, given by the caller. Never reused. */
  id: z.string(),
  label: z.string().min(1),
  help: z.string().exactOptional(),
};
const options = z.array(z.strictObject({ value: z.string(), label: z.string() })).min(1);

/** The simple-type definitions, each with `extra` keys. */
function simpleTypes<E extends z.ZodRawShape>(extra: E) {
  const shape = { ...common, ...extra };
  return [
    z.strictObject({ ...shape, type: z.literal('text') }),
    z.strictObject({ ...shape, type: z.literal('longText') }),
    z.strictObject({
      ...shape,
      type: z.literal('number'),
      unit: z.string().min(1).exactOptional(),
    }),
    z.strictObject({ ...shape, type: z.literal('enum'), options }),
    z.strictObject({ ...shape, type: z.literal('boolean') }),
  ] as const;
}

const retired = {
  /**
   * A removed attribute: hidden, its values kept and still valid, its ID never reused. Removing
   * one outright would leave values no definition explains.
   */
  retired: z.boolean().exactOptional(),
};

/** Checks one stored attribute definition. */
export const userAttributeSchema = z.discriminatedUnion('type', [
  ...simpleTypes(retired),
  z.strictObject({
    ...common,
    ...retired,
    type: z.literal('table'),
    columns: z.array(z.discriminatedUnion('type', simpleTypes({}))).min(1),
  }),
]);

/** One user attribute definition. */
export type UserAttribute = z.infer<typeof userAttributeSchema>;

/** Checks the stored attributes of every class: class ID → its attributes, in display order. */
export const userAttributesSchema = z.record(z.string(), z.array(z.unknown()));

/** The stored attributes of every class. Entries are checked when applied. */
export type UserAttributes = Readonly<Record<string, readonly unknown[]>>;

/** A class definition with its user attributes, and the attributes that could not be added. */
export interface DefinitionWithAttributes {
  readonly definition: ClassDefinition;
  /** Each attribute left out and why, prefixed with `classId.userData`. */
  readonly problems: readonly string[];
}

/** Attributes and table columns are optional unless overridden, and shown. */
const OPTIONAL = { required: false, hidden: false } as const;

/** An attribute as a field definition. A retired one is hidden. */
function attributeField({ retired = false, ...attribute }: UserAttribute): FieldDefinition {
  if (attribute.type !== 'table') return { ...attribute, ...OPTIONAL, hidden: retired };
  const columns = attribute.columns.map((c): SimpleFieldDefinition => ({ ...c, ...OPTIONAL }));
  return { ...attribute, ...OPTIONAL, hidden: retired, columns };
}

/**
 * `definition` with the attributes in `attributes` for its class added as the `userData` group and
 * its "Custom fields" section. A malformed or unsound attribute, or a repeated ID, is reported and
 * left out. With no attributes, `definition` comes back unchanged.
 */
export function withUserAttributes(
  definition: ClassDefinition,
  attributes: UserAttributes,
): DefinitionWithAttributes {
  const problems: string[] = [];
  const prefix = `${definition.id}.${USER_DATA}`;
  const fields: FieldDefinition[] = [];
  for (const [index, raw] of (attributes[definition.id] ?? []).entries()) {
    const parsed = userAttributeSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(`${prefix}: attribute ${String(index + 1)} is not a valid attribute`);
      continue;
    }
    const field = attributeField(parsed.data);
    const unsound = definitionProblems(field, prefix, 1);
    if (fields.some((other) => other.id === field.id)) {
      problems.push(`${prefix}.${field.id}: duplicate attribute`);
    } else if (unsound.length > 0) problems.push(...unsound);
    else fields.push(field);
  }
  if (fields.length === 0) return { definition, problems };

  const group: GroupField = {
    id: USER_DATA,
    type: 'group',
    label: USER_DATA_SECTION.label,
    required: false,
    hidden: false,
    fields,
  };
  return {
    definition: {
      ...definition,
      fields: [...definition.fields, group],
      sections: [...definition.sections, { ...USER_DATA_SECTION, fieldIds: [USER_DATA] }],
    },
    problems,
  };
}

/**
 * A record's core and user values as one object, the shape a definition with user attributes
 * describes: `data` plus `userData` under its reserved key.
 */
export function recordValues(record: {
  readonly data: Readonly<Record<string, unknown>>;
  readonly userData: Readonly<Record<string, unknown>>;
}): Readonly<Record<string, unknown>> {
  return Object.keys(record.userData).length === 0
    ? record.data
    : { ...record.data, [USER_DATA]: record.userData };
}

/** Record values (see {@link recordValues}) split back into core `data` and `userData`. */
export function splitRecordValues(values: Readonly<Record<string, unknown>>): {
  data: Record<string, unknown>;
  userData: Record<string, unknown>;
} {
  const { [USER_DATA]: user, ...data } = values;
  const userData =
    typeof user === 'object' && user !== null && !Array.isArray(user)
      ? { ...(user as Readonly<Record<string, unknown>>) }
      : {};
  return { data, userData };
}
