/**
 * Natural sort for list names (DECISIONS › List sort): case and accents ignored, numbers by value,
 * so VFD-2 comes before VFD-10. Worked out as a key that sorts the same way under plain string
 * comparison, so IndexedDB can keep lists in order with an index.
 *
 * @packageDocumentation
 */

/** Longest digit run kept in a key; a longer one is cut (no real name has one). */
const MAX_DIGITS = 99;

/**
 * The sort key of `name`: lower case, accents removed, and every run of digits written as its
 * length (two digits) then the digits without leading zeros. Compared as plain strings, keys
 * order names naturally.
 */
export function naturalSortKey(name: string): string {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
  return plain.replace(/\d+/g, (run) => {
    const digits = (run.replace(/^0+(?=\d)/, '') || '0').slice(0, MAX_DIGITS);
    return `${String(digits.length).padStart(2, '0')}${digits}`;
  });
}

/** Anything listed in natural order: its {@link naturalSortKey}, and its ID to break ties. */
export interface NaturallySorted {
  readonly sortKey: string;
  readonly id: string;
}

/** Compares by sort key, then ID, for `Array.prototype.sort`: the lists' one order. */
export function compareNaturally(a: NaturallySorted, b: NaturallySorted): number {
  if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
