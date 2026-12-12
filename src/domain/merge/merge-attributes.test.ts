import { describe, expect, it } from 'vitest';
import type { UserAttribute } from '../schema/user-attributes.ts';
import { mergeAttributes } from './merge-attributes.ts';

const torque: UserAttribute = { id: 'torque', label: 'Torque', type: 'text' };
const colour: UserAttribute = {
  id: 'colour',
  label: 'Colour',
  type: 'enum',
  options: [{ value: 'red', label: 'Red' }],
};
const terminals: UserAttribute = {
  id: 'terminals',
  label: 'Terminals',
  type: 'table',
  columns: [{ id: 'tag', label: 'Tag', type: 'text' }],
};

describe('mergeAttributes', () => {
  it('adds fields and classes this phone lacks, keeping its order and labels', () => {
    const result = mergeAttributes(
      { device: [torque] },
      { device: [{ ...torque, label: 'Torque (Nm)' }, colour], panel: [terminals] },
    );
    expect(result.attributes).toEqual({ device: [torque, colour], panel: [terminals] });
    expect(result.changes).toEqual([
      { classId: 'device', attributeId: 'colour', change: 'added' },
      { classId: 'panel', attributeId: 'terminals', change: 'added' },
    ]);
    expect(result.conflicts).toEqual([]);
  });

  it('adds enum options and table columns, and keeps a retirement', () => {
    const result = mergeAttributes(
      { device: [colour, terminals] },
      {
        device: [
          {
            ...colour,
            options: [
              { value: 'red', label: 'Rot' },
              { value: 'blue', label: 'Blue' },
            ],
          },
          {
            ...terminals,
            retired: true,
            columns: [
              { id: 'tag', label: 'Tag', type: 'text' },
              { id: 'size', label: 'Size', type: 'number', unit: 'mm' },
            ],
          },
        ],
      },
    );
    expect(result.attributes['device']).toEqual([
      {
        ...colour,
        options: [
          { value: 'red', label: 'Red' },
          { value: 'blue', label: 'Blue' },
        ],
      },
      {
        ...terminals,
        retired: true,
        columns: [
          { id: 'tag', label: 'Tag', type: 'text' },
          { id: 'size', label: 'Size', type: 'number', unit: 'mm' },
        ],
      },
    ]);
    expect(result.changes.map((change) => change.change)).toEqual([
      'options added',
      'columns added',
      'retired',
    ]);
    const unchanged = mergeAttributes(
      { device: [{ ...colour, retired: true }] },
      { device: [colour] },
    );
    expect(unchanged.changes).toEqual([]);
    expect(unchanged.attributes['device']?.[0]?.retired).toBe(true);
  });

  it('reports a change of type, of a field or a table column, as a conflict', () => {
    const result = mergeAttributes(
      { device: [torque, terminals] },
      {
        device: [
          { id: 'torque', label: 'Torque', type: 'number' },
          { ...terminals, columns: [{ id: 'tag', label: 'Tag', type: 'boolean' }] },
        ],
      },
    );
    expect(result.conflicts).toEqual([
      { classId: 'device', attributeId: 'torque', local: 'text', incoming: 'number' },
      { classId: 'device', attributeId: 'terminals.tag', local: 'text', incoming: 'boolean' },
    ]);
    expect(result.attributes['device']).toEqual([torque, terminals]);
  });
});
