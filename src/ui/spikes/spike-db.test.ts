import { describe, expect, it } from 'vitest';
import { clearStore, countValues, getAllValues, getValue, listKeys, putValue } from './spike-db.ts';

describe('spike database', () => {
  it('stores, lists, reads and clears values', async () => {
    await putValue('captures', 2, { n: 2 });
    await putValue('captures', 1, { n: 1 });
    expect(await countValues('captures')).toBe(2);
    expect(await listKeys('captures')).toEqual([1, 2]);
    expect(await getValue('captures', 1)).toEqual({ n: 1 });
    expect(await getValue('captures', 3)).toBeUndefined();
    expect(await getAllValues('captures')).toEqual([{ n: 1 }, { n: 2 }]);
    await clearStore('captures');
    expect(await countValues('captures')).toBe(0);
  });
});
