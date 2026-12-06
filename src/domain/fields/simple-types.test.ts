import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  VLAN_ID_LIMITS,
  type BooleanField,
  type EnumField,
  type LongTextField,
  type NumberField,
  type TextField,
} from './field-definition.ts';
import {
  emptyValueOf,
  exportField,
  isFieldComplete,
  valueSchemaOf,
} from './field-type-registry.ts';

const base = { label: 'F', required: true, hidden: false } as const;
const name: TextField = { ...base, id: 'name', type: 'text' };
const notes: LongTextField = { ...base, id: 'notes', type: 'longText' };
const amps: NumberField = { ...base, id: 'amperage', type: 'number', unit: 'A' };
const height: NumberField = { ...base, id: 'height', type: 'number' };
const phase: EnumField = {
  ...base,
  id: 'phase',
  type: 'enum',
  options: [
    { value: 'single', label: 'Single phase' },
    { value: 'three', label: 'Three phase' },
  ],
};
const fused: BooleanField = { ...base, id: 'fused', type: 'boolean' };

/** Whether parsing succeeds. */
const valid = (field: Parameters<typeof valueSchemaOf>[0], value: unknown) =>
  valueSchemaOf(field).safeParse(value).success;

/** Any finite number. */
const finite = fc.double({ noNaN: true, noDefaultInfinity: true });

describe.each([name, notes])('$type', (field) => {
  it('is complete only when not blank', () => {
    expect(isFieldComplete(field, 'MCC-1')).toBe(true);
    expect(isFieldComplete(field, '')).toBe(false);
    expect(isFieldComplete(field, ' \t\n')).toBe(false);
    expect(emptyValueOf(field)).toBe('');
  });

  it('round-trips any string through export', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(valid(field, text)).toBe(true);
        expect(exportField(field.id, field, text)).toEqual({ [field.id]: text });
        expect(isFieldComplete(field, text)).toBe(text.trim() !== '');
      }),
    );
  });

  it('rejects anything but a string', () => {
    fc.assert(
      fc.property(
        fc.anything().filter((v) => typeof v !== 'string'),
        (v) => !valid(field, v),
      ),
    );
  });
});

describe('number', () => {
  it('is complete once a number is entered', () => {
    expect(isFieldComplete(height, { value: 0 })).toBe(true);
    expect(isFieldComplete(height, undefined)).toBe(false);
    expect(emptyValueOf(height)).toBeUndefined();
  });

  it('starts at its default when it has one', () => {
    const vlan: NumberField = { ...height, id: 'vlanId', default: 1 };
    expect(emptyValueOf(vlan)).toEqual({ value: 1 });
    expect(valid(vlan, emptyValueOf(vlan))).toBe(true);
    expect(exportField('vlanId', vlan, { value: 1 })).toEqual({
      vlanId: 1,
      'vlanId.unit': null,
    });
  });

  it('keeps to its limits: minimum, maximum and whole numbers, each optional', () => {
    const vlan: NumberField = { ...height, ...VLAN_ID_LIMITS };
    expect([1, 20, 4094].map((n) => valid(vlan, { value: n }))).toEqual([true, true, true]);
    expect([0, 4095, 1.5].map((n) => valid(vlan, { value: n }))).toEqual([false, false, false]);
    expect(valid({ ...height, min: 0 }, { value: 1e9 })).toBe(true);
    expect(valid({ ...height, max: 10 }, { value: -5.5 })).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('rejects %s', (n) => {
    expect(valid(height, { value: n })).toBe(false);
  });

  it('rejects extra keys, a string number and a bare number', () => {
    expect(valid(height, { value: 1, scale: 2 })).toBe(false);
    expect(valid(height, { value: '1' })).toBe(false);
    expect(valid(height, 1)).toBe(false);
  });

  it('accepts only its own unit when it has a fixed one', () => {
    expect(valid(amps, { value: 15, unit: 'A' })).toBe(true);
    expect(valid(amps, { value: 15 })).toBe(true);
    expect(valid(amps, { value: 15, unit: 'mA' })).toBe(false);
    expect(valid(height, { value: 15, unit: 'mm' })).toBe(true);
  });

  it('exports the fixed unit when the value has none', () => {
    expect(exportField('amperage', amps, { value: 15 })).toEqual({
      amperage: 15,
      'amperage.unit': 'A',
    });
    expect(exportField('height', height, { value: 15 })).toEqual({
      height: 15,
      'height.unit': null,
    });
    expect(exportField('height', height, undefined)).toEqual({ height: null, 'height.unit': null });
  });

  it('round-trips any finite number and unit through export', () => {
    fc.assert(
      fc.property(finite, fc.option(fc.string(), { nil: undefined }), (value, unit) => {
        const entered = unit === undefined ? { value } : { value, unit };
        expect(valid(height, entered)).toBe(true);
        expect(isFieldComplete(height, entered)).toBe(true);
        const cells = exportField('h', height, entered);
        expect(cells.h).toBe(value);
        expect(cells['h.unit']).toBe(unit ?? null);
      }),
    );
  });
});

describe('enum', () => {
  it('accepts only an option value, not its label', () => {
    expect(valid(phase, 'three')).toBe(true);
    expect(valid(phase, 'Three phase')).toBe(false);
    expect(valid(phase, '')).toBe(false);
  });

  it('starts at its default option when it has one', () => {
    const units: EnumField = { ...phase, id: 'units', default: 'three' };
    expect(emptyValueOf(units)).toBe('three');
    expect(isFieldComplete(units, emptyValueOf(units))).toBe(true);
  });

  it('is complete once an option is picked', () => {
    expect(isFieldComplete(phase, 'single')).toBe(true);
    expect(isFieldComplete(phase, undefined)).toBe(false);
    expect(emptyValueOf(phase)).toBeUndefined();
  });

  it('round-trips any option through export and rejects any other string', () => {
    const values = phase.options.map((option) => option.value);
    fc.assert(
      fc.property(fc.constantFrom(...values), (value) => {
        expect(exportField('phase', phase, value)).toEqual({ phase: value });
      }),
    );
    fc.assert(
      fc.property(
        fc.string().filter((s) => !values.includes(s)),
        (s) => !valid(phase, s),
      ),
    );
  });
});

describe('boolean', () => {
  it('is complete once touched, whichever the answer', () => {
    expect(isFieldComplete(fused, true)).toBe(true);
    expect(isFieldComplete(fused, false)).toBe(true);
    expect(isFieldComplete(fused, undefined)).toBe(false);
    expect(emptyValueOf(fused)).toBeUndefined();
  });

  it('round-trips through export and rejects truthy look-alikes', () => {
    fc.assert(fc.property(fc.boolean(), (b) => exportField('fused', fused, b).fused === b));
    for (const v of ['true', 1, 0, null]) expect(valid(fused, v)).toBe(false);
  });
});
