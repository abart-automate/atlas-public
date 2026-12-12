import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasDatabase } from '../../persistence/database.ts';
import { CHECK_DATABASE, clearCheck, runPartOne, runPartTwo } from './persistence-check.ts';

describe('the persistence device check', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes every step of both parts, then clears its database', async () => {
    vi.stubGlobal('navigator', {
      onLine: false,
      storage: { persisted: () => Promise.resolve(true) },
    });
    const one = await runPartOne();
    expect(one.rows.filter((row) => row['ok'] !== true)).toEqual([]);
    expect(one.rows).toHaveLength(6);
    if (one.state === undefined) throw new Error('No state from part one');
    expect(one.state).toMatchObject({ live: 8, total: 9 });

    const two = await runPartTwo(one.state);
    expect(two.filter((row) => row['ok'] !== true)).toEqual([]);
    expect(two.at(-1)?.['detail']).toBe('persisted true, online false');

    await clearCheck();
    const db = new AtlasDatabase(CHECK_DATABASE);
    expect(await db.records.count()).toBe(0);
    db.close();
  });

  it('reports a step that fails instead of stopping', async () => {
    vi.stubGlobal('navigator', { onLine: true, storage: {} });
    const one = await runPartOne();
    if (one.state === undefined) throw new Error('No state from part one');
    const two = await runPartTwo({ ...one.state, total: 99 });
    expect(two.map((row) => row['ok'])).toEqual([false, true, true, true, false]);
  });
});
