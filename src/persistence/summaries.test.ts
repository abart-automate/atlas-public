import { describe, expect, it } from 'vitest';
import {
  createClassRegistry,
  defineClass,
  type MigrationRegistry,
  type RecordEnvelope,
} from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase, SummaryRow } from './database.ts';
import { RecordRepository } from './record-repository.ts';
import { SUMMARY_DESCRIPTION_LENGTH, summaryDescription, summaryRow } from './summaries.ts';

const text = (id: string, required = false) =>
  ({ id, type: 'text', label: id, required, hidden: false }) as const;
const reference = (id: string, target: string) =>
  ({
    id,
    type: 'reference',
    label: id,
    target,
    multiple: false,
    required: false,
    hidden: false,
  }) as const;

/** A placed class at version 2, whose version 1 called the maker `make`. Name is required. */
const pump = defineClass({
  id: 'pump',
  label: 'Pump',
  version: 2,
  parts: [
    text('name', true),
    reference('area', 'area'),
    reference('panel', 'panel'),
    text('maker'),
    text('notes'),
  ],
});
const place = (id: string) =>
  defineClass({ id, label: id, version: 1, parts: [text('name', true)] });
const classes = createClassRegistry([pump, place('area'), place('panel')]);
const migrations: MigrationRegistry = {
  pump: { 1: ({ make, ...rest }) => ({ ...rest, maker: make }) },
};

function repositoryOn(db: AtlasDatabase): RecordRepository {
  return new RecordRepository({ db, session: testSession(), classes, migrations });
}

function stored(overrides: Partial<RecordEnvelope> = {}): RecordEnvelope {
  return {
    id: 'r1',
    projectId: 'p1',
    classId: 'pump',
    schemaVersion: 2,
    data: { name: 'P-1', area: ['a1'], panel: ['pn1'], maker: 'Acme' },
    userData: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'Ann',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

/** Saves a pump named `name` in project p1 and returns its ID. */
async function savedPump(
  repository: RecordRepository,
  data: Record<string, unknown>,
): Promise<string> {
  const draft = repository.newDraft('p1', 'pump');
  const result = await repository.save({ ...draft, data });
  if (!result.ok) throw new Error('not saved');
  return draft.id;
}

describe('summaryDescription', () => {
  it('trims, and cuts a long description with an ellipsis', () => {
    expect(summaryDescription('  North end ')).toBe('North end');
    const exact = 'a'.repeat(SUMMARY_DESCRIPTION_LENGTH);
    expect(summaryDescription(exact)).toBe(exact);
    const cut = summaryDescription(`${'a'.repeat(SUMMARY_DESCRIPTION_LENGTH - 2)} b c`);
    expect(cut).toHaveLength(SUMMARY_DESCRIPTION_LENGTH - 1);
    expect(cut.endsWith('a…')).toBe(true);
  });
});

describe('summaryRow', () => {
  it('keeps the start of a description that is not blank', () => {
    const data = { name: 'P-1', description: ' Feed pump ' };
    const shape = { definition: pump, columns: [] };
    expect(summaryRow(stored({ data }), shape).description).toBe('Feed pump');
    expect(summaryRow(stored(), shape)).not.toHaveProperty('description');
  });

  it('holds the keys, the completion and the chosen columns that have a value', () => {
    expect(summaryRow(stored(), { definition: pump, columns: ['maker', 'notes'] })).toEqual({
      id: 'r1',
      projectId: 'p1',
      classId: 'pump',
      name: 'P-1',
      sortKey: 'p-011',
      areaId: 'a1',
      panelId: 'pn1',
      completion: { done: 1, total: 1 },
      columns: { maker: 'Acme' },
    });
  });
});

describe('summaryPage', () => {
  it('pages through a class in natural name order, live records only', async () => {
    const repository = repositoryOn(testDatabase());
    const names = ['P-10', 'p-2', 'P-1', 'Q-1', 'P-11', 'P-3', 'p-3'];
    const ids: Record<string, string> = {};
    for (const name of names) ids[name] = await savedPump(repository, { name });
    await repository.delete(ids['Q-1'] ?? '');
    const pages: string[][] = [];
    let after: SummaryRow | undefined;
    for (;;) {
      const rows = await repository.summaryPage('p1', 'pump', {
        ...(after === undefined ? {} : { after }),
        limit: 2,
      });
      if (rows.length === 0) break;
      pages.push(rows.map((r) => r.name));
      after = rows.at(-1);
    }
    // P-3 and p-3 tie on the sort key; the page boundary between them loses neither.
    expect(pages).toEqual([
      ['P-1', 'p-2'],
      ['P-3', 'p-3'],
      ['P-10', 'P-11'],
    ]);
    expect(await repository.summaryPage('p1', 'area')).toEqual([]);
    expect((await repository.summaryPage('p1', 'pump')).length).toBe(6);
  });
});

describe('summariesInArea', () => {
  it('lists the live records placed in an Area, every class, in natural name order', async () => {
    const repository = repositoryOn(testDatabase());
    await savedPump(repository, { name: 'P-10', area: ['a1'] });
    await savedPump(repository, { name: 'P-2', area: ['a1'] });
    await savedPump(repository, { name: 'Elsewhere', area: ['a2'] });
    const gone = await savedPump(repository, { name: 'P-1', area: ['a1'] });
    await repository.delete(gone);
    expect((await repository.summariesInArea('p1', 'a1')).map((row) => row.name)).toEqual([
      'P-2',
      'P-10',
    ]);
    expect(await repository.summariesInArea('p1', 'none')).toEqual([]);
  });
});

describe('summaries kept by the record repository', () => {
  it('are written on save and edit, and follow undo and redo', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const id = await savedPump(repository, { name: '' });
    expect(await db.summaries.get(id)).toMatchObject({
      name: '',
      completion: { done: 0, total: 1 },
    });
    await repository.edit(id, 'name', 'P-2');
    await repository.edit(id, 'area', ['a2']);
    expect(await db.summaries.get(id)).toMatchObject({
      name: 'P-2',
      areaId: 'a2',
      completion: { done: 1, total: 1 },
    });
    await repository.undo('p1');
    await repository.undo('p1');
    expect(await db.summaries.get(id)).toMatchObject({ name: '', completion: { done: 0 } });
    expect(await db.summaries.get(id)).not.toHaveProperty('areaId');
    await repository.redo('p1');
    expect((await db.summaries.get(id))?.name).toBe('P-2');
    expect(await db.summaries.where('[projectId+classId]').equals(['p1', 'pump']).count()).toBe(1);
  });

  it('are rewritten when a record is migrated on read', async () => {
    const db = testDatabase();
    await db.records.add(stored({ schemaVersion: 1, data: { name: 'Old', make: 'Acme' } }));
    const repository = repositoryOn(db);
    await repository.settings.setListColumns('pump', ['maker']);
    expect((await db.summaries.get('r1'))?.columns).toEqual({ maker: 'Acme' });
    await db.summaries.clear();
    await repository.get('r1');
    expect(await db.summaries.get('r1')).toMatchObject({ name: 'Old', columns: { maker: 'Acme' } });
  });
});

describe('summaries rebuilt by settings', () => {
  it('follow the list columns of their class', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const id = await savedPump(repository, { name: 'P', maker: 'Acme', notes: 'n' });
    expect((await db.summaries.get(id))?.columns).toEqual({});
    await repository.settings.setListColumns('pump', ['notes', 'maker']);
    expect((await db.summaries.get(id))?.columns).toEqual({ notes: 'n', maker: 'Acme' });
  });

  it('count required overrides and user attributes, and drop them on reset', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const { settings } = repository;
    const id = await savedPump(repository, { name: 'P' });
    await settings.setOverride('pump', 'maker', { required: true });
    expect((await db.summaries.get(id))?.completion).toEqual({ done: 1, total: 2 });
    await settings.saveUserAttribute('pump', { id: 'tag', type: 'text', label: 'Tag' });
    await settings.setOverride('pump', 'userData.tag', { required: true });
    expect((await db.summaries.get(id))?.completion).toEqual({ done: 1, total: 3 });
    await settings.retireUserAttribute('pump', 'tag');
    await settings.resetOverride('pump', 'maker');
    expect((await db.summaries.get(id))?.completion).toEqual({ done: 1, total: 1 });
  });

  it('skip a record that cannot be read, keeping its old summary, and leave tombstones out', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    await savedPump(repository, { name: 'P' });
    await db.records.bulkAdd([
      stored({ id: 'broken', schemaVersion: 9 }),
      stored({ id: 'gone', deleted: true }),
    ]);
    await db.summaries.put({
      ...summaryRow(stored({ id: 'broken' }), { definition: pump, columns: [] }),
    });
    await repository.settings.setListColumns('pump', ['maker']);
    expect((await db.summaries.toCollection().primaryKeys()).sort()).toEqual(['broken', 'id-1']);
    expect((await db.summaries.get('broken'))?.columns).toEqual({});
  });
});
