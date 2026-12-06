/**
 * Test helpers: a fresh database on its own fake IndexedDB, and a session with a fixed clock and
 * counting IDs, so stored rows are predictable.
 *
 * @packageDocumentation
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { AtlasDatabase, DATABASE_NAME } from '../database.ts';
import type { Session } from '../session.ts';

/** A database on `factory` (a new one by default); a second call on the same factory reopens it. */
export function testDatabase(factory: IDBFactory = new IDBFactory()): AtlasDatabase {
  return new AtlasDatabase(DATABASE_NAME, { indexedDB: factory, IDBKeyRange });
}

/** A session at a fixed time whose IDs count up: `id-1`, `id-2`, … */
export function testSession(overrides: Partial<Session> = {}): Session {
  let next = 0;
  return {
    deviceId: 'device-1',
    userName: 'Tester',
    now: () => '2026-12-05T10:00:00.000Z',
    newId: () => `id-${String(++next)}`,
    ...overrides,
  };
}
