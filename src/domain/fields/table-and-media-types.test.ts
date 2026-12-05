import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { MediaSlotField, TableField } from './field-definition.ts';
import {
  emptyValueOf,
  exportField,
  isFieldComplete,
  valueSchemaOf,
} from './field-type-registry.ts';
import { mediaKindOf, slotAccepts } from './media-kinds.ts';

const base = { label: 'F', required: true, hidden: false } as const;
const wiring: TableField = {
  ...base,
  id: 'wiring',
  type: 'table',
  columns: [
    { ...base, id: 'terminal', type: 'text' },
    { ...base, id: 'gauge', type: 'number', unit: 'AWG' },
    {
      ...base,
      id: 'colour',
      type: 'enum',
      options: [
        { value: 'red', label: 'Red' },
        { value: 'black', label: 'Black' },
      ],
    },
    { ...base, id: 'shielded', type: 'boolean' },
  ],
};
const photos: MediaSlotField = {
  ...base,
  id: 'deviceFront',
  type: 'mediaSlot',
  accepts: ['image'],
};
const anyMedia: MediaSlotField = {
  ...photos,
  id: 'otherMedia',
  accepts: ['image', 'video', 'audio'],
  minCount: 3,
};

/** Whether parsing succeeds. */
const valid = (field: Parameters<typeof valueSchemaOf>[0], value: unknown) =>
  valueSchemaOf(field).safeParse(value).success;

/** Any valid wiring row; every cell may be left blank. */
const wiringRow = fc.record(
  {
    id: fc.uuid({ version: 7 }),
    terminal: fc.string(),
    gauge: fc.record({ value: fc.integer({ min: 0, max: 40 }) }),
    colour: fc.constantFrom('red', 'black'),
    shielded: fc.boolean(),
  },
  { requiredKeys: ['id'] },
);

describe('table', () => {
  it('checks each cell against its column', () => {
    expect(
      valid(wiring, [
        { id: 'r1', terminal: 'X1:1', gauge: { value: 14 }, colour: 'red', shielded: true },
      ]),
    ).toBe(true);
    expect(valid(wiring, [{ id: 'r1', colour: 'blue' }])).toBe(false);
    expect(valid(wiring, [{ id: 'r1', gauge: { value: 14, unit: 'mm²' } }])).toBe(false);
    expect(valid(wiring, [{ id: 'r1', terminal: 7 }])).toBe(false);
  });

  it('allows blank cells but not unknown columns or rows without an ID', () => {
    expect(valid(wiring, [{ id: 'r1' }])).toBe(true);
    expect(valid(wiring, [{ id: 'r1', note: 'x' }])).toBe(false);
    expect(valid(wiring, [{ terminal: 'X1:1' }])).toBe(false);
    expect(valid(wiring, [{ id: '' }])).toBe(false);
  });

  it('needs distinct row IDs, so rows can be linked later', () => {
    expect(valid(wiring, [{ id: 'r1' }, { id: 'r1' }])).toBe(false);
  });

  it('is complete with one row, or minCount rows', () => {
    expect(emptyValueOf(wiring)).toEqual([]);
    expect(isFieldComplete(wiring, [])).toBe(false);
    expect(isFieldComplete(wiring, [{ id: 'r1' }])).toBe(true);
    expect(isFieldComplete({ ...wiring, minCount: 2 }, [{ id: 'r1' }])).toBe(false);
  });

  it('accepts any rows of valid cells and exports their count', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(wiringRow, { selector: (row) => row.id, maxLength: 6 }),
        (rows) => {
          expect(valid(wiring, rows)).toBe(true);
          expect(isFieldComplete(wiring, rows)).toBe(rows.length > 0);
          expect(exportField('wiring', wiring, rows)).toEqual({ wiring: rows.length });
        },
      ),
    );
  });
});

describe('mediaSlot', () => {
  it('holds an ordered list of distinct media IDs', () => {
    expect(emptyValueOf(photos)).toEqual([]);
    expect(valid(photos, ['m2', 'm1'])).toBe(true);
    expect(valid(photos, ['m1', 'm1'])).toBe(false);
    expect(valid(photos, 'm1')).toBe(false);
  });

  it('is complete at minCount, at least one', () => {
    expect(isFieldComplete(photos, [])).toBe(false);
    expect(isFieldComplete(photos, ['m1'])).toBe(true);
    expect(isFieldComplete(anyMedia, ['m1', 'm2'])).toBe(false);
    expect(isFieldComplete(anyMedia, ['m1', 'm2', 'm3'])).toBe(true);
  });

  it('exports its count, whatever the order', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.uuid({ version: 7 }), { maxLength: 10 }), (ids) => {
        expect(exportField('media', anyMedia, ids)).toEqual({ media: ids.length });
        expect(isFieldComplete(anyMedia, ids)).toBe(ids.length >= 3);
      }),
    );
  });

  it.each([
    ['image/jpeg', 'image'],
    ['IMAGE/HEIC', 'image'],
    ['video/quicktime', 'video'],
    ['audio/mp4', 'audio'],
    ['application/pdf', undefined],
    ['', undefined],
  ])('takes %s as %s', (mime, kind) => {
    expect(mediaKindOf(mime)).toBe(kind);
  });

  it('accepts only its own kinds', () => {
    expect(slotAccepts(photos, 'image/png')).toBe(true);
    expect(slotAccepts(photos, 'video/mp4')).toBe(false);
    expect(slotAccepts(anyMedia, 'audio/webm')).toBe(true);
    expect(slotAccepts(anyMedia, 'text/plain')).toBe(false);
  });
});
