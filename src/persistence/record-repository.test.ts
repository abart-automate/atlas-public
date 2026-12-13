import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  createClassRegistry,
  defineClass,
  type MigrationRegistry,
  type RecordEnvelope,
} from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { HISTORY_STEPS, RecordRepository, StoredRecordError } from './record-repository.ts';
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

  it('checks a draft as a save would, without storing it', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const draft = repository.newDraft('p1', 'switchBox');
    const bad = await repository.checkDraft({ ...draft, data: { ...draft.data, name: 7 } });
    expect(bad.errors.map((issue) => issue.path)).toEqual(['name']);
    const good = await repository.checkDraft({ ...draft, data: { ...draft.data, name: 'SW-1' } });
    expect(good).toEqual({ errors: [], warnings: [] });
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

describe('RecordRepository edits', () => {
  const later = '2026-12-06T09:00:00.000Z';

  /** A saved switch box, and a repository whose clock is a day later, run by another user. */
  async function saved(db: AtlasDatabase = testDatabase()) {
    const creator = repositoryOn(db);
    const draft = creator.newDraft('p1', 'switchBox');
    await creator.save({ ...draft, data: { ...draft.data, name: 'SW-1' } });
    const editor = repositoryOn(
      db,
      testSession({ userName: 'Bo', deviceId: 'device-2', now: () => later }),
    );
    return { db, editor, id: draft.id };
  }

  it('commits one field at once, with update stamps and a history step', async () => {
    const { db, editor, id } = await saved();
    const result = await editor.edit(id, 'config.note', 'core');
    expect(result.ok).toBe(true);
    const record = await db.records.get(id);
    expect(record?.data).toEqual({
      units: 'in',
      name: 'SW-1',
      config: { vlan: { value: 1 }, note: 'core' },
    });
    expect(record).toMatchObject({
      createdBy: 'Tester',
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedBy: 'Bo',
      updatedAt: later,
      deviceId: 'device-2',
    });
    expect(record?.stamps['config.note']).toBe(later);
    expect(record?.stamps['name']).toBe('2026-12-05T10:00:00.000Z');
    expect(await db.history.toArray()).toEqual([
      {
        seq: 1,
        projectId: 'p1',
        step: 'id-1',
        recordId: id,
        fieldPath: 'config.note',
        before: undefined,
        after: 'core',
        at: later,
      },
    ]);
  });

  it('fills a field the change makes apply, in the same step', async () => {
    const { db, editor, id } = await saved();
    await editor.edit(id, 'units', 'mm');
    expect((await db.records.get(id))?.data['speed']).toEqual({ value: 100 });
    const history = await db.history.toArray();
    expect(history.map((h) => [h.step, h.fieldPath, h.after])).toEqual([
      ['id-1', 'units', 'mm'],
      ['id-1', 'speed', { value: 100 }],
    ]);
    expect((await db.records.get(id))?.stamps['speed']).toBe(later);
  });

  it('clears a field with undefined', async () => {
    const { db, editor, id } = await saved();
    await editor.edit(id, 'name', undefined);
    expect((await db.records.get(id))?.data).not.toHaveProperty('name');
    expect((await db.history.toArray())[0]).toMatchObject({ before: 'SW-1', after: undefined });
  });

  it('writes nothing for the same value, or when validation fails', async () => {
    const { db, editor, id } = await saved();
    const before = await db.records.get(id);
    expect(await editor.edit(id, 'name', 'SW-1')).toEqual({
      ok: true,
      record: before,
      warnings: [],
    });
    const failed = await editor.edit(id, 'name', 42);
    expect(failed.ok ? [] : failed.errors.map((e) => e.path)).toEqual(['name']);
    expect(await db.records.get(id)).toEqual(before);
    expect(await db.history.count()).toBe(0);
  });

  it('migrates an older record as it edits it', async () => {
    const db = testDatabase();
    await db.records.add(row({ schemaVersion: 1, data: { title: 'Fan' } }));
    await repositoryOn(db).edit('w1', 'name', 'Blower');
    expect(await db.records.get('w1')).toMatchObject({
      schemaVersion: 2,
      data: { name: 'Blower' },
    });
  });

  it('refuses a missing or deleted record, a path that is not a field, and no user name', async () => {
    const { db, editor, id } = await saved();
    await expect(editor.edit('missing', 'name', 'x')).rejects.toThrow('No record missing');
    await expect(editor.edit(id, 'config', {})).rejects.toThrow('"config" is not a field');
    await expect(editor.edit(id, 'nope', 1)).rejects.toThrow('"nope" is not a field');
    const unnamed = repositoryOn(db, testSession({ userName: '' }));
    await expect(unnamed.edit(id, 'name', 'x')).rejects.toThrow('user name');
    await db.records.update(id, { deleted: true });
    await expect(editor.edit(id, 'name', 'x')).rejects.toThrow(`Record ${id} is deleted`);
  });
});

describe('RecordRepository undo and redo', () => {
  /** A repository whose clock ticks one minute per call, from 10:00. */
  function ticking(db: AtlasDatabase) {
    let minute = 0;
    const start = Date.parse('2026-12-05T10:00:00.000Z');
    return repositoryOn(
      db,
      testSession({ now: () => new Date(start + 60_000 * minute++).toISOString() }),
    );
  }

  async function savedBox(repository: RecordRepository, projectId = 'p1') {
    const draft = repository.newDraft(projectId, 'switchBox');
    await repository.save({ ...draft, data: { ...draft.data, name: 'SW-1' } });
    return draft.id;
  }

  it('undoes the newest step, stamped now, and redoes it', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    await repository.edit(id, 'name', 'SW-2');
    const undone = await repository.undo('p1');
    expect(undone.map((r) => r.data['name'])).toEqual(['SW-1']);
    const record = await db.records.get(id);
    expect(record?.data['name']).toBe('SW-1');
    expect(record?.stamps['name']).toBe('2026-12-05T10:02:00.000Z');
    expect(record?.updatedAt).toBe('2026-12-05T10:02:00.000Z');
    expect((await db.history.toArray()).map((h) => h.undone)).toEqual([true]);

    await repository.redo('p1');
    expect((await db.records.get(id))?.data['name']).toBe('SW-2');
    expect((await db.history.toArray()).map((h) => h.undone)).toEqual([false]);
  });

  it('says whether there is a step to undo and one to redo', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    expect(await repository.historyState('p1')).toEqual({ canUndo: false, canRedo: false });
    await repository.edit(id, 'name', 'SW-2');
    expect(await repository.historyState('p1')).toEqual({ canUndo: true, canRedo: false });
    await repository.undo('p1');
    expect(await repository.historyState('p1')).toEqual({ canUndo: false, canRedo: true });
    await repository.redo('p1');
    expect(await repository.historyState('p1')).toEqual({ canUndo: true, canRedo: false });
    expect(await repository.historyState('p2')).toEqual({ canUndo: false, canRedo: false });
  });

  it('undoes a change and the defaults it filled as one step', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    await repository.edit(id, 'units', 'mm');
    await repository.undo('p1');
    const record = await db.records.get(id);
    expect(record?.data['units']).toBe('in');
    expect(record?.data).not.toHaveProperty('speed');
  });

  it('undoes steps newest first, and redoes them oldest first', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    await repository.edit(id, 'name', 'A');
    await repository.edit(id, 'name', 'B');
    await repository.undo('p1');
    await repository.undo('p1');
    expect((await db.records.get(id))?.data['name']).toBe('SW-1');
    await repository.redo('p1');
    expect((await db.records.get(id))?.data['name']).toBe('A');
  });

  it('has nothing to undo or redo at first, and keeps each project apart', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    expect(await repository.undo('p1')).toEqual([]);
    expect(await repository.redo('p1')).toEqual([]);
    const other = await savedBox(repository, 'p2');
    await repository.edit(other, 'name', 'X');
    expect(await repository.undo('p1')).toEqual([]);
    expect(await repository.redo('p2')).toEqual([]);
  });

  it('clears the redo list on a new change', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    await repository.edit(id, 'name', 'A');
    await repository.undo('p1');
    await repository.edit(id, 'config.note', 'new');
    expect(await repository.redo('p1')).toEqual([]);
    expect((await db.history.toArray()).map((h) => h.fieldPath)).toEqual(['config.note']);
  });

  it('keeps history across restarts', async () => {
    const factory = new IDBFactory();
    const first = ticking(testDatabase(factory));
    const id = await savedBox(first);
    await first.edit(id, 'name', 'A');
    const reopened = ticking(testDatabase(factory));
    expect((await reopened.undo('p1')).map((r) => r.data['name'])).toEqual(['SW-1']);
  });

  it(`keeps only the newest ${String(HISTORY_STEPS)} steps of a project`, async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    for (let n = 1; n <= HISTORY_STEPS + 1; n += 1)
      await repository.edit(id, 'name', `N${String(n)}`);
    const history = await db.history.toArray();
    expect(history).toHaveLength(HISTORY_STEPS);
    expect(history[0]?.after).toBe('N2');
  });

  it('refuses to undo onto a record that is gone, or without a user name', async () => {
    const db = testDatabase();
    const repository = ticking(db);
    const id = await savedBox(repository);
    await repository.edit(id, 'name', 'A');
    const unnamed = repositoryOn(db, testSession({ userName: '' }));
    await expect(unnamed.undo('p1')).rejects.toThrow('user name');
    await db.records.delete(id);
    await expect(repository.undo('p1')).rejects.toThrow(`No record ${id}`);
  });
});

describe('RecordRepository with user attributes', () => {
  it('saves, validates and edits custom fields through the effective definition', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    await repository.settings.saveUserAttribute('widget', {
      id: 'assetTag',
      type: 'text',
      label: 'Asset tag',
    });
    const draft = repository.newDraft('p1', 'widget');
    const bad = await repository.save({ ...draft, userData: { assetTag: 5 } });
    expect(bad.ok ? [] : bad.errors.map((e) => e.path)).toEqual(['userData.assetTag']);
    const good = await repository.save({
      ...draft,
      data: { name: 'W' },
      userData: { assetTag: 'A1' },
    });
    expect(good.ok && good.record.stamps).toEqual({
      name: '2026-12-05T10:00:00.000Z',
      'userData.assetTag': '2026-12-05T10:00:00.000Z',
    });
    await repository.edit(draft.id, 'userData.assetTag', 'A2');
    expect(await db.records.get(draft.id)).toMatchObject({
      data: { name: 'W' },
      userData: { assetTag: 'A2' },
    });
    await repository.undo('p1');
    expect((await db.records.get(draft.id))?.userData).toEqual({ assetTag: 'A1' });
  });
});
