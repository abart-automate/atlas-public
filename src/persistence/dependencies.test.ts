/**
 * Smoke test for the persistence dependencies: Dexie runs on fake-indexeddb in tests, and uuidv7
 * gives IDs that sort by creation time.
 */
import Dexie, { type EntityTable } from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { uuidv7 } from 'uuidv7';
import { describe, expect, it } from 'vitest';

interface Row {
  id: string;
  projectId: string;
}

describe('persistence dependencies', () => {
  it('Dexie stores and queries rows on fake-indexeddb', async () => {
    const db = new Dexie('smoke', { indexedDB: new IDBFactory(), IDBKeyRange }) as Dexie & {
      rows: EntityTable<Row, 'id'>;
    };
    db.version(1).stores({ rows: 'id, projectId' });
    await db.rows.bulkAdd([
      { id: 'a', projectId: 'p1' },
      { id: 'b', projectId: 'p2' },
    ]);
    expect(await db.rows.where('projectId').equals('p2').toArray()).toEqual([
      { id: 'b', projectId: 'p2' },
    ]);
    db.close();
  });

  it('uuidv7 gives version 7 UUIDs that sort in creation order', () => {
    const ids = Array.from({ length: 100 }, () => uuidv7());
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect([...ids].sort()).toEqual(ids);
  });
});
