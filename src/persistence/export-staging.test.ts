import { describe, expect, it } from 'vitest';
import { testDatabase } from './__fixtures__/test-database.ts';
import { clearStaging, stagedPartSink } from './export-staging.ts';

const chunk = (size: number, value: number) => new Uint8Array(size).fill(value);

describe('stagedPartSink', () => {
  it('stores pieces as it goes and builds the part from them, in order', async () => {
    const db = testDatabase();
    const sink = stagedPartSink(db, 'e1', 1, 10);
    sink.push(chunk(6, 1));
    sink.push(chunk(6, 2));
    await sink.drain();
    expect(await db.exportStaging.count()).toBe(1);
    sink.push(chunk(3, 3));
    const part = await sink.finish();
    expect(part.type).toBe('application/zip');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(
      Uint8Array.from([...chunk(6, 1), ...chunk(6, 2), ...chunk(3, 3)]),
    );
    expect(await db.exportStaging.orderBy('key').primaryKeys()).toEqual([
      'e1/0001/000000',
      'e1/0001/000001',
    ]);
  });

  it('gives an empty part when nothing was pushed', async () => {
    const part = await stagedPartSink(testDatabase(), 'e1', 1).finish();
    expect(part.size).toBe(0);
  });

  it('reports a failed write', async () => {
    const db = testDatabase();
    db.close();
    const sink = stagedPartSink(db, 'e1', 1, 1);
    sink.push(chunk(2, 1));
    await expect(sink.finish()).rejects.toThrow();
  });
});

describe('clearStaging', () => {
  it('deletes one export’s pieces, or all', async () => {
    const db = testDatabase();
    for (const exportId of ['e1', 'e2']) {
      const sink = stagedPartSink(db, exportId, 1, 1);
      sink.push(chunk(2, 1));
      await sink.finish();
    }
    await clearStaging(db, 'e1');
    expect(await db.exportStaging.toCollection().primaryKeys()).toEqual(['e2/0001/000000']);
    await clearStaging(db);
    expect(await db.exportStaging.count()).toBe(0);
  });
});
