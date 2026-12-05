import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ClearanceField, DimensionsField, ReferenceField } from './field-definition.ts';
import {
  emptyValueOf,
  exportField,
  isFieldComplete,
  valueSchemaOf,
} from './field-type-registry.ts';

const base = { label: 'F', required: true, hidden: false } as const;
const area: ReferenceField = {
  ...base,
  id: 'area',
  type: 'reference',
  target: 'area',
  multiple: false,
};
const panel: ReferenceField = { ...area, id: 'panel', target: 'panel', dependsOn: 'area' };
const powers: ReferenceField = {
  ...area,
  id: 'power',
  target: 'power',
  multiple: true,
  minCount: 2,
};
const size: DimensionsField = { ...base, id: 'size', type: 'dimensions' };
const clearance: ClearanceField = { ...base, id: 'clearance', type: 'clearance' };

/** Whether parsing succeeds. */
const valid = (field: Parameters<typeof valueSchemaOf>[0], value: unknown) =>
  valueSchemaOf(field).safeParse(value).success;

const recordId = fc.uuid({ version: 7 });
const length = fc.double({ min: 0, max: 1e6, noNaN: true });

describe('reference', () => {
  it('stores even a single link as a list', () => {
    expect(valid(area, ['a1'])).toBe(true);
    expect(valid(area, 'a1')).toBe(false);
    expect(emptyValueOf(area)).toEqual([]);
  });

  it('holds at most one link unless multiple', () => {
    expect(valid(panel, ['p1', 'p2'])).toBe(false);
    expect(valid(powers, ['p1', 'p2'])).toBe(true);
  });

  it('rejects blank and repeated IDs', () => {
    expect(valid(powers, [''])).toBe(false);
    expect(valid(powers, ['p1', 'p1'])).toBe(false);
  });

  it('is complete with at least one link, or minCount when set', () => {
    expect(isFieldComplete(area, [])).toBe(false);
    expect(isFieldComplete(area, ['a1'])).toBe(true);
    expect(isFieldComplete(powers, ['p1'])).toBe(false);
    expect(isFieldComplete(powers, ['p1', 'p2'])).toBe(true);
  });

  it('round-trips any set of IDs through export', () => {
    fc.assert(
      fc.property(fc.uniqueArray(recordId, { maxLength: 8 }), (ids) => {
        const field = { ...powers, minCount: 1 };
        expect(valid(field, ids)).toBe(true);
        expect(isFieldComplete(field, ids)).toBe(ids.length > 0);
        const cell = exportField('power', field, ids).power;
        expect(cell === '' ? [] : String(cell).split(';')).toEqual(ids);
      }),
    );
  });
});

describe('dimensions', () => {
  it('needs height and width; depth is optional', () => {
    expect(valid(size, { h: 72, w: 36 })).toBe(true);
    expect(valid(size, { h: 72, w: 36, d: 12 })).toBe(true);
    expect(valid(size, { h: 72 })).toBe(false);
    expect(valid(size, { h: 72, w: 36, d: undefined })).toBe(false);
    expect(isFieldComplete(size, { h: 0, w: 0 })).toBe(true);
    expect(emptyValueOf(size)).toBeUndefined();
  });

  it('rejects negative and non-finite lengths', () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(valid(size, { h: bad, w: 1 })).toBe(false);
    }
  });

  it('round-trips any size through export', () => {
    fc.assert(
      fc.property(length, length, fc.option(length, { nil: undefined }), (h, w, d) => {
        const value = d === undefined ? { h, w } : { h, w, d };
        expect(valid(size, value)).toBe(true);
        expect(exportField('size', size, value)).toEqual({
          'size.h': h,
          'size.w': w,
          'size.d': d ?? null,
        });
      }),
    );
  });
});

describe('clearance', () => {
  it('needs all six sides', () => {
    const full = { top: 6, bottom: 6, left: 0, right: 0, front: 36, back: 0 };
    expect(isFieldComplete(clearance, full)).toBe(true);
    const fiveSides: Partial<typeof full> = { ...full };
    delete fiveSides.back;
    expect(valid(clearance, fiveSides)).toBe(false);
    expect(valid(clearance, { ...full, top: -1 })).toBe(false);
    expect(emptyValueOf(clearance)).toBeUndefined();
  });

  it('round-trips any clearance through export, one column per side', () => {
    const sides = fc.record({
      top: length,
      bottom: length,
      left: length,
      right: length,
      front: length,
      back: length,
    });
    fc.assert(
      fc.property(sides, (value) => {
        expect(valid(clearance, value)).toBe(true);
        const cells = exportField('c', clearance, value);
        expect(Object.keys(cells)).toEqual([
          'c.top',
          'c.bottom',
          'c.left',
          'c.right',
          'c.front',
          'c.back',
        ]);
        for (const [side, n] of Object.entries(value)) expect(cells[`c.${side}`]).toBe(n);
      }),
    );
  });
});
