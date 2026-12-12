import { describe, expect, it } from 'vitest';
import { FIELD_TYPES, type FieldDefinitionOf, type FieldType } from './field-definition.ts';
import {
  emptyValueOf,
  exportField,
  exportRows,
  FIELD_TYPE_REGISTRY,
  fieldPath,
  handlerOf,
  isFieldComplete,
  valueSchemaOf,
} from './field-type-registry.ts';
import type { FieldValue } from './field-values.ts';

/** Builds a field definition with the common defaults. */
function field<T extends FieldType>(
  type: T,
  extra: Omit<FieldDefinitionOf<T>, 'id' | 'type' | 'label' | 'required' | 'hidden'>,
): FieldDefinitionOf<T> {
  return {
    id: 'f',
    type,
    label: 'F',
    required: true,
    hidden: false,
    ...extra,
  } as FieldDefinitionOf<T>;
}

const voltage = field('number', { unit: 'V' });
const phase = {
  ...field('enum', { options: [{ value: '3', label: 'Three phase' }] }),
  id: 'phase',
};

interface Example<T extends FieldType> {
  readonly field: FieldDefinitionOf<T>;
  /** A valid value that makes the field complete (none for `derived`). */
  readonly complete: FieldValue<T>;
  /** A valid value that leaves it incomplete, when the type has one. */
  readonly incomplete?: FieldValue<T>;
  readonly invalid: unknown;
}

/** One example per field type; the mapped type makes a missing one a compile error. */
const EXAMPLES: { readonly [T in FieldType]: Example<T> } = {
  text: { field: field('text', {}), complete: 'MCC-1', incomplete: '  ', invalid: 3 },
  longText: { field: field('longText', {}), complete: 'line\nline', incomplete: '', invalid: null },
  number: { field: voltage, complete: { value: 480, unit: 'V' }, invalid: { value: '480' } },
  enum: { field: phase, complete: '3', invalid: '1' },
  boolean: { field: field('boolean', {}), complete: false, invalid: 'yes' },
  reference: {
    field: field('reference', { target: 'area', multiple: false }),
    complete: ['a1'],
    incomplete: [],
    invalid: ['a1', 'a2'],
  },
  dimensions: {
    field: field('dimensions', {}),
    complete: { h: 72, w: 36 },
    invalid: { h: -1, w: 2 },
  },
  clearance: {
    field: field('clearance', {}),
    complete: { top: 6, bottom: 6, left: 0, right: 0, front: 36, back: 0 },
    invalid: { top: 6 },
  },
  table: {
    field: field('table', {
      columns: [
        { ...field('text', {}), id: 'terminal' },
        { ...field('number', {}), id: 'gauge' },
      ],
    }),
    complete: [{ id: 'r1', terminal: 'X1:1', gauge: { value: 14 } }],
    incomplete: [],
    invalid: [
      { id: 'r1', terminal: 'X1:1' },
      { id: 'r1', terminal: 'X1:2' },
    ],
  },
  mediaSlot: {
    field: field('mediaSlot', { accepts: ['image'], minCount: 2 }),
    complete: ['m1', 'm2'],
    incomplete: ['m1'],
    invalid: ['m1', 'm1'],
  },
  ports: {
    field: field('ports', {}),
    complete: [{ id: 'p1', number: '1', networkId: 'n1', params: { ipAddress: '10.0.0.5' } }],
    incomplete: [],
    invalid: [{ id: 'p1', number: 1 }],
  },
  switchPorts: {
    field: field('switchPorts', {}),
    complete: [{ id: 's1', number: '1', vlanId: 10, link: { recordId: 'd1', portId: 'p1' } }],
    incomplete: [],
    invalid: [{ id: 's1', number: '1', vlanId: 5000 }],
  },
  children: {
    field: field('children', { childClass: 'card' }),
    complete: ['c1'],
    incomplete: [],
    invalid: [''],
  },
  derived: { field: field('derived', {}), complete: undefined, invalid: 'stored' },
  group: {
    field: field('group', {
      fields: [
        { ...voltage, id: 'voltage' },
        { ...phase, required: false },
      ],
    }),
    complete: { voltage: { value: 480 } },
    incomplete: { phase: '3' },
    invalid: { voltage: { value: 480 }, unknown: 1 },
  },
};

describe('field-type registry', () => {
  it('has exactly one entry per field type', () => {
    expect(Object.keys(FIELD_TYPE_REGISTRY).sort()).toEqual([...FIELD_TYPES].sort());
  });

  describe.each(FIELD_TYPES.map((type) => [type, EXAMPLES[type] as Example<FieldType>] as const))(
    '%s',
    (type, example) => {
      const { field: definition } = example;

      it('is found by the field', () => {
        expect(handlerOf(definition)).toBe(FIELD_TYPE_REGISTRY[type]);
      });

      it('accepts a valid value and rejects an invalid one', () => {
        expect(valueSchemaOf(definition).safeParse(example.complete).success).toBe(true);
        expect(valueSchemaOf(definition).safeParse(example.invalid).success).toBe(false);
      });

      it('judges completion', () => {
        const counted = handlerOf(definition).counted;
        expect(isFieldComplete(definition, example.complete)).toBe(counted);
        expect(isFieldComplete(definition, undefined)).toBe(false);
        expect(isFieldComplete(definition, example.invalid)).toBe(false);
        if (example.incomplete !== undefined) {
          expect(isFieldComplete(definition, example.incomplete)).toBe(false);
        }
      });

      it('starts empty and incomplete', () => {
        const empty = emptyValueOf(definition);
        if (empty !== undefined)
          expect(valueSchemaOf(definition).safeParse(empty).success).toBe(true);
        expect(isFieldComplete(definition, empty)).toBe(false);
      });

      it('exports the same columns whatever the value', () => {
        const header = Object.keys(exportField('x', definition, undefined));
        expect(Object.keys(exportField('x', definition, example.complete))).toEqual(header);
        expect(Object.keys(exportField('x', definition, example.invalid))).toEqual(header);
        for (const column of header) expect(column === 'x' || column.startsWith('x.')).toBe(true);
      });
    },
  );

  it('flattens values into prefixed columns', () => {
    expect(
      exportField('input', EXAMPLES.group.field, {
        voltage: { value: 480, unit: 'V' },
        phase: '3',
      }),
    ).toEqual({
      'input.voltage': 480,
      'input.voltage.unit': 'V',
      'input.phase': '3',
    });
    expect(exportField('size', EXAMPLES.dimensions.field, { h: 72, w: 36 })).toEqual({
      'size.h': 72,
      'size.w': 36,
      'size.d': null,
    });
    expect(exportField('area', EXAMPLES.reference.field, ['a1'])).toEqual({ area: 'a1' });
    expect(exportField('wiring', EXAMPLES.table.field, EXAMPLES.table.complete)).toEqual({
      wiring: 1,
    });
    expect(exportField('link', EXAMPLES.derived.field, undefined)).toEqual({});
  });

  it('exports rows for lists of rows only, an invalid list as none', () => {
    const lists = FIELD_TYPES.filter((type) => FIELD_TYPE_REGISTRY[type].exportRows !== undefined);
    expect(lists.sort()).toEqual(['ports', 'switchPorts', 'table']);
    for (const type of lists) {
      const example = EXAMPLES[type] as Example<FieldType>;
      expect(exportRows(example.field, example.complete)).toHaveLength(1);
      expect(exportRows(example.field, example.invalid)).toEqual([]);
    }
    expect(exportRows(EXAMPLES.text.field, 'MCC-1')).toBeUndefined();
  });

  it('shows linked records by name, and ports by number, when the context knows them', () => {
    const context = {
      nameOf: (id: string) => ({ a1: 'Line 1', d1: 'VFD', n1: 'Plant LAN' })[id],
      portNumberOf: (recordId: string, portId: string) =>
        recordId === 'd1' && portId === 'p1' ? 'X1' : undefined,
    };
    const many = { ...EXAMPLES.reference.field, multiple: true };
    expect(exportField('area', many, ['a1', 'gone'], context)).toEqual({ area: 'Line 1;gone' });
    expect(exportRows(EXAMPLES.table.field, EXAMPLES.table.complete, context)).toEqual([
      { terminal: 'X1:1', gauge: 14, 'gauge.unit': null },
    ]);
    expect(
      exportRows(
        EXAMPLES.ports.field,
        [
          {
            id: 'p1',
            number: '1',
            networkId: 'n1',
            params: {
              ipAddress: '10.0.0.5',
              speed: { value: 100, unit: 'Mb/s' },
              rate: { value: 9 },
            },
          },
          { id: 'p2', number: '2', networkId: '', params: {} },
        ],
        context,
      ),
    ).toEqual([
      {
        number: '1',
        network: 'Plant LAN',
        'params.ipAddress': '10.0.0.5',
        'params.rate': 9,
        'params.speed': 100,
        'params.speed.unit': 'Mb/s',
      },
      { number: '2', network: null },
    ]);
    expect(
      exportRows(
        EXAMPLES.switchPorts.field,
        [
          ...EXAMPLES.switchPorts.complete,
          { id: 's2', number: '2', link: { recordId: 'x', portId: 'y' } },
          { id: 's3', number: '3' },
        ],
        context,
      ),
    ).toEqual([
      { number: '1', vlanId: 10, 'link.record': 'VFD', 'link.port': 'X1' },
      { number: '2', vlanId: null, 'link.record': 'x', 'link.port': 'y' },
      { number: '3', vlanId: null, 'link.record': null, 'link.port': null },
    ]);
  });

  it('lets a multiple reference hold many records', () => {
    const many = { ...EXAMPLES.reference.field, multiple: true };
    expect(valueSchemaOf(many).safeParse(['a1', 'a2']).success).toBe(true);
  });

  it('builds field paths', () => {
    expect(fieldPath('', 'name')).toBe('name');
    expect(fieldPath('input', 'voltage')).toBe('input.voltage');
  });
});
