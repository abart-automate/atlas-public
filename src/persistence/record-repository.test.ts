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
import type { Session } from './session.ts';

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

/** A class with defaults: a units pick-list, a group holding a VLAN, and a conditional field. */
const switchBox = defineClass({
  id: 'switchBox',
  label: 'Switch box',
  version: 1,
  parts: [
    { id: 'name', type: 'text', label: 'Name', required: true, hidden: false },
    {
      id: 'units',
      type: 'enum',
      label: 'Units',
      options: [
        { value: 'in', label: 'Inches' },
        { value: 'mm', label: 'Millimetres' },
      ],
      default: 'in',
      required: false,
      hidden: false,
    },
    {
      id: 'config',
      type: 'group',
      label: 'Config',
      required: false,
      hidden: false,
      fields: [
        { id: 'vlan', type: 'number', label: 'VLAN', default: 1, required: false, hidden: false },
        { id: 'note', type: 'text', label: 'Note', required: false, hidden: false },
      ],
    },
    {
      id: 'speed',
      type: 'number',
      label: 'Speed',
      default: 100,
      required: false,
      hidden: false,
      when: { path: 'units', values: ['mm'] },
    },
  ],
});

function repositoryOn(db: AtlasDatabase, session: Session = testSession()): RecordRepository {
  return new RecordRepository({
    db,
    session,
    classes: createClassRegistry([widget, gadget, switchBox]),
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

describe('RecordRepository drafts and saves', () => {
  it("starts a draft in memory from the class's defaults, with a new ID", async () => {
    const db = testDatabase();
    const draft = repositoryOn(db).newDraft('p1', 'switchBox');
    expect(draft).toEqual({
      id: 'id-1',
      projectId: 'p1',
      classId: 'switchBox',
      data: { units: 'in', config: { vlan: { value: 1 } } },
      userData: {},
    });
    expect(await db.records.count()).toBe(0);
  });

  it('refuses a draft of an unknown class', () => {
    expect(() => repositoryOn(testDatabase()).newDraft('p1', 'robot')).toThrow(
      'Unknown class "robot"',
    );
  });

  it('saves the envelope with creation stamps and a stamp per filled field', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const draft = repositoryOn(db).newDraft('p1', 'switchBox');
    const result = await repository.save({
      ...draft,
      data: { ...draft.data, name: 'SW-1', config: { vlan: { value: 20 }, note: 'core' } },
    });
    const at = '2026-12-05T10:00:00.000Z';
    const expected = {
      id: 'id-1',
      projectId: 'p1',
      classId: 'switchBox',
      schemaVersion: 1,
      data: { units: 'in', name: 'SW-1', config: { vlan: { value: 20 }, note: 'core' } },
      userData: {},
      createdAt: at,
      createdBy: 'Tester',
      updatedAt: at,
      updatedBy: 'Tester',
      deviceId: 'device-1',
      stamps: { name: at, units: at, 'config.vlan': at, 'config.note': at },
      deleted: false,
    };
    expect(result).toEqual({ ok: true, record: expected, warnings: [] });
    expect(await db.records.get('id-1')).toEqual(expected);
    expect(await repository.get('id-1')).toEqual(expected);
  });

  it('blocks a save with errors and stores nothing', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const draft = repository.newDraft('p1', 'switchBox');
    const result = await repository.save({ ...draft, data: { ...draft.data, name: 7 } });
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors.map((issue) => issue.path)).toEqual(['name']);
    expect(await db.records.count()).toBe(0);
  });

  it('refuses to save a draft twice, or before the user name is set', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const draft = repository.newDraft('p1', 'widget');
    await repository.save(draft);
    await expect(repository.save(draft)).rejects.toThrow();
    const unnamed = repositoryOn(db, testSession({ userName: '' }));
    await expect(unnamed.save(unnamed.newDraft('p1', 'widget'))).rejects.toThrow(
      'Cannot save before the user name is set',
    );
    expect(await db.records.count()).toBe(1);
  });
});
