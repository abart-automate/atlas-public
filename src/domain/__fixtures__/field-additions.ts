/**
 * Arbitrary field additions for the schema-driven regression tests (domain and persistence
 * halves): any shipped class, a new field of any counted type (required or not) and a value that
 * completes it, and the class rebuilt with only that field added.
 *
 * @packageDocumentation
 */
import fc from 'fast-check';
import { CLASSES } from '../classes/class-registry.ts';
import type { FieldDefinition, FieldType } from '../fields/field-definition.ts';
import { TOMBSTONE_PATH } from '../record-envelope.ts';
import { defineClass, RESERVED_FIELD_ID, type ClassDefinition } from '../schema/define-class.ts';

/** A field (without its ID) and a value that completes it. */
type Sample = readonly [WithoutId<FieldDefinition>, unknown];

/** `Omit<F, 'id'>` for each member of a union. */
type WithoutId<F> = F extends unknown ? Omit<F, 'id'> : never;

const common = { label: 'Added', hidden: false } as const;
const someText = fc.string({ minLength: 1 }).filter((text) => text.trim() !== '');
const someLength = fc.double({ min: 0, max: 1e6, noNaN: true });
const someCount = fc.integer({ min: 1, max: 3 });
const ids = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}${String(index)}`);

/**
 * A field of each counted type with a complete value. The mapped type makes a new field type a
 * compile error here until it is covered. `derived` never counts, so it is not listed.
 */
const SAMPLES: { readonly [T in Exclude<FieldType, 'derived'>]: fc.Arbitrary<Sample> } = {
  text: someText.map((value) => [{ ...common, type: 'text', required: true }, value]),
  longText: someText.map((value) => [{ ...common, type: 'longText', required: true }, value]),
  number: fc
    .record({
      value: fc.double({ noNaN: true, noDefaultInfinity: true }),
      unit: fc.constantFrom('V', 'A', ''),
    })
    .map(({ value, unit }) =>
      unit === ''
        ? [{ ...common, type: 'number', required: true }, { value }]
        : [
            { ...common, type: 'number', unit, required: true },
            { value, unit },
          ],
    ),
  enum: fc.uniqueArray(someText, { minLength: 1, maxLength: 5 }).chain((values) =>
    fc.constantFrom(...values).map((value): Sample => [
      {
        ...common,
        type: 'enum',
        options: values.map((option) => ({ value: option, label: option })),
        required: true,
      },
      value,
    ]),
  ),
  boolean: fc.boolean().map((value) => [{ ...common, type: 'boolean', required: true }, value]),
  reference: fc
    .boolean()
    .map((multiple) => [
      { ...common, type: 'reference', target: 'area', multiple, required: true },
      ['r1'],
    ]),
  dimensions: fc
    .record({ h: someLength, w: someLength })
    .map((value) => [{ ...common, type: 'dimensions', required: true }, value]),
  clearance: fc
    .record({
      top: someLength,
      bottom: someLength,
      left: someLength,
      right: someLength,
      front: someLength,
      back: someLength,
    })
    .map((value) => [{ ...common, type: 'clearance', required: true }, value]),
  table: someCount.map((minCount) => [
    {
      ...common,
      type: 'table',
      columns: [{ id: 'tag', type: 'text', label: 'Tag', required: false, hidden: false }],
      required: true,
      minCount,
    },
    ids('row', minCount).map((id) => ({ id, tag: id })),
  ]),
  mediaSlot: someCount.map((minCount) => [
    { ...common, type: 'mediaSlot', accepts: ['image'], required: true, minCount },
    ids('media', minCount),
  ]),
  ports: someCount.map((minCount) => [
    { ...common, type: 'ports', required: true, minCount },
    ids('port', minCount).map((id) => ({ id, number: id, networkId: 'n1', params: {} })),
  ]),
  switchPorts: someCount.map((minCount) => [
    { ...common, type: 'switchPorts', required: true, minCount },
    ids('sp', minCount).map((id) => ({ id, number: id, vlanId: 10 })),
  ]),
  children: someCount.map((minCount) => [
    { ...common, type: 'children', childClass: 'card', required: true, minCount },
    ids('child', minCount),
  ]),
  group: someText.map((value) => [
    {
      ...common,
      type: 'group',
      fields: [{ id: 'inner', type: 'text', label: 'Inner', required: true, hidden: false }],
      required: true,
    },
    { inner: value },
  ]),
};

/** An arbitrary shipped class, a new field for it (required or not) and a value completing it. */
export const addition = fc
  .record({
    definition: fc.constantFrom(...CLASSES.all),
    sample: fc.oneof(...Object.values(SAMPLES)),
    id: fc.stringMatching(/^[a-z][A-Za-z0-9]{0,11}$/),
    required: fc.boolean(),
  })
  .filter(
    ({ definition, id }) =>
      id !== RESERVED_FIELD_ID &&
      id !== TOMBSTONE_PATH &&
      !definition.fields.some((field) => field.id === id),
  )
  .map(({ definition, sample: [shape, value], id, required }) => {
    const field: FieldDefinition = { ...shape, id, required };
    return { definition, field, value };
  });

/** `definition` rebuilt with `field` added: the only change made. */
export function withField(definition: ClassDefinition, field: FieldDefinition): ClassDefinition {
  const { id, label, version } = definition;
  return defineClass({ id, label, version, parts: [...definition.fields, field] });
}
