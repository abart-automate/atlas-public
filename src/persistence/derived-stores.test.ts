import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass, type RecordEnvelope } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { rollupRow, writeDerived } from './derived-stores.ts';
import { RecordRepository } from './record-repository.ts';

const shown = { required: false, hidden: false } as const;
const name = { id: 'name', type: 'text', label: 'Name', required: true, hidden: false } as const;
const reference = (id: string) =>
  ({ id, type: 'reference', label: id, target: id, multiple: false, ...shown }) as const;

/** A rack holds slots, as a Controller holds Cards. Each needs its name; a slot also its maker. */
const rack = defineClass({
  id: 'rack',
  label: 'Rack',
  version: 1,
  parts: [
    name,
    reference('area'),
    reference('panel'),
    {
      id: 'slots',
      type: 'children',
      label: 'Slots',
      childClass: 'slot',
      required: true,
      hidden: false,
    },
  ],
});
const slot = defineClass({
  id: 'slot',
  label: 'Slot',
  version: 1,
  parts: [name, { id: 'maker', type: 'text', label: 'Maker', required: true, hidden: false }],
});
const place = (id: string) => defineClass({ id, label: id, version: 1, parts: [name] });
const classes = createClassRegistry([rack, slot, place('area'), place('panel')]);

function repositoryOn(db: AtlasDatabase): RecordRepository {
  return new RecordRepository({ db, session: testSession(), classes, migrations: {} });
}

async function saved(
  repository: RecordRepository,
  classId: string,
  data: Record<string, unknown>,
): Promise<string> {
  const draft = repository.newDraft('p1', classId);
  const result = await repository.save({ ...draft, data });
  if (!result.ok) throw new Error('not saved');
  return draft.id;
}

function stored(id: string, data: Record<string, unknown>, deleted = false): RecordEnvelope {
  return {
    id,
    projectId: 'p1',
    classId: 'rack',
    schemaVersion: 1,
    data,
    userData: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'Ann',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'Ann',
    deviceId: 'd',
    stamps: {},
    deleted,
  };
}

/** Every derived row, for comparing an incremental result with a rebuild. */
async function derivedRows(db: AtlasDatabase) {
  return {
    links: await db.links.orderBy('id').toArray(),
    summaries: await db.summaries.orderBy('id').toArray(),
    rollups: await db.rollups.orderBy('scopeId').toArray(),
  };
}

describe('roll-ups and families', () => {
  it('count a Controller with its Cards, the Cards sitting where it does', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const s1 = await saved(repository, 'slot', { name: 'S1' });
    const r1 = await saved(repository, 'rack', {
      name: 'R1',
      area: ['a1'],
      panel: ['pn1'],
      slots: [s1],
    });
    expect(await db.summaries.get(s1)).toMatchObject({
      parentId: r1,
      areaId: 'a1',
      panelId: 'pn1',
      completion: { done: 1, total: 2 },
    });
    expect((await db.summaries.get(r1))?.completion).toEqual({ done: 3, total: 4 });
    for (const scope of ['p1', 'a1', 'pn1']) {
      expect(await repository.rollup('p1', scope)).toEqual({
        scopeId: scope,
        projectId: 'p1',
        counts: { rack: 1, slot: 1 },
        completion: { done: 3, total: 4 },
      });
    }

    await repository.edit(s1, 'maker', 'Acme');
    expect((await db.summaries.get(r1))?.completion).toEqual({ done: 4, total: 4 });
    expect((await repository.rollup('p1', 'pn1')).completion).toEqual({ done: 4, total: 4 });
  });

  it('follow a Card out of its Controller, and a Controller to another Area', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const s1 = await saved(repository, 'slot', { name: 'S1', maker: 'Acme' });
    const r1 = await saved(repository, 'rack', { name: 'R1', area: ['a1'], slots: [s1] });
    await repository.edit(r1, 'slots', []);
    const card = await db.summaries.get(s1);
    expect(card).not.toHaveProperty('parentId');
    expect(card).not.toHaveProperty('areaId');
    expect(await repository.rollup('p1', 'a1')).toMatchObject({
      counts: { rack: 1 },
      completion: { done: 1, total: 2 },
    });
    expect((await repository.rollup('p1')).completion).toEqual({ done: 3, total: 4 });

    await repository.edit(r1, 'area', ['a2']);
    expect(await db.rollups.get('a1')).toBeUndefined();
    expect(await repository.rollup('p1', 'a1')).toEqual({
      scopeId: 'a1',
      projectId: 'p1',
      counts: {},
      completion: { done: 0, total: 0 },
    });
    expect((await repository.rollup('p1', 'a2')).counts).toEqual({ rack: 1 });

    await repository.undo('p1');
    await repository.undo('p1');
    expect((await db.summaries.get(s1))?.areaId).toBe('a1');
  });

  it('are rebuilt from the records to the same rows as kept on every write', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const s1 = await saved(repository, 'slot', { name: 'S1' });
    const s2 = await saved(repository, 'slot', { name: 'S2', maker: 'Acme' });
    const r1 = await saved(repository, 'rack', { name: 'R1', area: ['a1'], slots: [s1, s2] });
    await saved(repository, 'rack', { name: 'R2', panel: ['pn1'] });
    await repository.edit(r1, 'slots', [s2]);
    await repository.settings.setOverride('slot', 'maker', { required: false });
    const kept = await derivedRows(db);
    await Promise.all([db.links.clear(), db.summaries.clear(), db.rollups.clear()]);
    await db.rollups.put(rollupRow('stale', 'p1', []));
    await repository.rebuildDerived('p1');
    expect(await derivedRows(db)).toEqual(kept);
  });

  it('drop a tombstoned record, and survive a cycle of children', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const context = repository.settings.derivedContext();
    const write = (records: RecordEnvelope[]) =>
      db.transaction(
        'rw',
        [db.records, db.links, db.summaries, db.rollups, db.settings, db.userAttributes],
        async () => {
          await db.records.bulkPut(records);
          await writeDerived(context, records);
        },
      );
    await write([
      stored('k1', { name: 'K1', slots: ['k2'] }),
      stored('k2', { name: 'K2', slots: ['k1'] }),
    ]);
    expect(await db.summaries.count()).toBe(2);
    expect((await repository.rollup('p1')).counts).toEqual({ rack: 2 });

    await write([stored('k1', { name: 'K1' }, true)]);
    expect(await db.summaries.toCollection().primaryKeys()).toEqual(['k2']);
    await write([stored('k2', { name: 'K2' }, true)]);
    expect(await db.summaries.count()).toBe(0);
    expect(await db.links.count()).toBe(0);
    expect(await db.rollups.count()).toBe(0);
  });

  it('keep the summary of a record that cannot be read', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const r1 = await saved(repository, 'rack', { name: 'R1' });
    const summary = await db.summaries.get(r1);
    await db.records.update(r1, { schemaVersion: 9 });
    await repository.rebuildDerived('p1');
    expect(await db.summaries.get(r1)).toEqual(summary);
  });
});
