import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { naturalSortKey } from './natural-sort.ts';

const sorted = (names: string[]) =>
  [...names].sort((a, b) => {
    const [x, y] = [naturalSortKey(a), naturalSortKey(b)];
    return x < y ? -1 : x > y ? 1 : 0;
  });

describe('naturalSortKey', () => {
  it('orders numbers by value, ignoring case', () => {
    expect(sorted(['VFD-10', 'vfd-11', 'VFD-2', 'VFD-1'])).toEqual([
      'VFD-1',
      'VFD-2',
      'VFD-10',
      'vfd-11',
    ]);
    expect(sorted(['Panel 100', 'Panel 20', 'Panel 3', 'MCC-1'])).toEqual([
      'MCC-1',
      'Panel 3',
      'Panel 20',
      'Panel 100',
    ]);
  });

  it('ignores accents and leading zeros, and orders several numbers in turn', () => {
    expect(naturalSortKey('Étage 007')).toBe(naturalSortKey('etage 7'));
    expect(sorted(['Rack 2 Slot 10', 'Rack 10 Slot 1', 'Rack 2 Slot 9'])).toEqual([
      'Rack 2 Slot 9',
      'Rack 2 Slot 10',
      'Rack 10 Slot 1',
    ]);
    expect(naturalSortKey('0')).toBe('010');
  });

  it('agrees with numeric order for any two numbers in the same name', () => {
    fc.assert(
      fc.property(fc.nat(), fc.nat(), fc.string({ maxLength: 4 }), (a, b, prefix) => {
        const x = naturalSortKey(`${prefix}${String(a)}`);
        const y = naturalSortKey(`${prefix}${String(b)}`);
        expect(x < y ? -1 : x > y ? 1 : 0).toBe(Math.sign(a - b));
      }),
    );
  });
});
