import { describe, expect, it } from 'vitest';
import {
  createClassRegistry,
  defineClass,
  type MigrationRegistry,
  type RecordEnvelope,
} from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { RecordRepository, StoredRecordError } from './record-repository.ts';

/** A class at version 2, whose version 1 called the name `title`. */
const widget = defineClass({
  id: 'widget',
  label: 'Widget',
  version: 2,
  parts: [{ id: 'name', type: 'text', label: 'Name', required: true, hidden: false }],
});
const gadget = defineClass({
  id: 'gadget',
  label: 'Gadget',
  version: 1,
  parts: [{ id: 'name', type: 'text', label: 'Name', required: true, hidden: false }],
});
const migrations: MigrationRegistry = {
  widget: { 1: ({ title, ...rest }) => ({ ...rest, name: title }) },
};

function row(overrides: Partial<RecordEnvelope> = {}): RecordEnvelope {
  return {
    id: 'w1',
    projectId: 'p1',
    classId: 'widget',
    schemaVersion: 2,
    data: { name: 'Pump' },
    userData: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'Ann',
    updatedAt: '2026-01-02T00:00:00.000Z',
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: { name: '2026-01-02T00:00:00.000Z' },
    deleted: false,
    ...overrides,
  };
}

function repositoryOn(db: AtlasDatabase): RecordRepository {
  return new RecordRepository({
    db,
    session: testSession(),
    classes: createClassRegistry([widget, gadget]),
    migrations,
  });
}

describe('RecordRepository reads', () => {
  it('gets a record by ID, or nothing', async () => {
    const db = testDatabase();
    await db.records.add(row());
    const repository = repositoryOn(db);
    expect(await repository.get('w1')).toEqual(row());
    expect(await repository.get('missing')).toBeUndefined();
  });

  it("lists one project's records of one class, live ones unless asked", async () => {
    const db = testDatabase();
    await db.records.bulkAdd([
      row({ id: 'a' }),
      row({ id: 'b', deleted: true }),
      row({ id: 'c', projectId: 'p2' }),
      row({ id: 'd', classId: 'gadget', schemaVersion: 1 }),
    ]);
    const repository = repositoryOn(db);
    const ids = (rows: readonly RecordEnvelope[]) => rows.map((r) => r.id);
    expect(ids(await repository.list('p1', 'widget'))).toEqual(['a']);
    expect(ids(await repository.list('p1', 'widget', { includeDeleted: true }))).toEqual([
      'a',
      'b',
    ]);
    expect(ids(await repository.list('p1', 'gadget'))).toEqual(['d']);
  });

  it('migrates records from an older class version and saves them back, stamps unchanged', async () => {
    const db = testDatabase();
    const old = row({ schemaVersion: 1, data: { title: 'Pump', size: 3 } });
    await db.records.bulkAdd([old, row({ id: 'w2' })]);
    const repository = repositoryOn(db);
    const expected = { ...old, schemaVersion: 2, data: { size: 3, name: 'Pump' } };
    expect(await repository.list('p1', 'widget')).toEqual([expected, row({ id: 'w2' })]);
    expect(await db.records.get('w1')).toEqual(expected);
    expect(await repository.get('w1')).toEqual(expected);
  });

  it('migrates on get as well', async () => {
    const db = testDatabase();
    await db.records.add(row({ schemaVersion: 1, data: { title: 'Fan' } }));
    expect((await repositoryOn(db).get('w1'))?.data).toEqual({ name: 'Fan' });
    expect((await db.records.get('w1'))?.schemaVersion).toBe(2);
  });

  it('refuses data from a newer app version, with a clear error', async () => {
    const db = testDatabase();
    await db.records.add(row({ schemaVersion: 3 }));
    const read = repositoryOn(db).get('w1');
    await expect(read).rejects.toThrow(StoredRecordError);
    await expect(read).rejects.toThrow(
      'Record w1 cannot be read: widget data is from version 3, newer than this app',
    );
    expect((await db.records.get('w1'))?.schemaVersion).toBe(3);
  });

  it('refuses a record of an unknown class or with a damaged envelope', async () => {
    const db = testDatabase();
    await db.records.bulkAdd([row({ id: 'x', classId: 'robot' }), row({ id: 'y' })]);
    await db.records.update('y', { createdAt: 'yesterday' });
    const repository = repositoryOn(db);
    await expect(repository.get('x')).rejects.toThrow('unknown class "robot"');
    await expect(repository.get('y')).rejects.toThrow('Record y cannot be read: damaged envelope');
  });
});
