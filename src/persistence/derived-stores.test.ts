import fc from 'fast-check';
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
/** Areas nest, as the shipped Area does through `parentArea`. */
const area = defineClass({
  id: 'area',
  label: 'Area',
  version: 1,
  parts: [name, { ...reference('area'), id: 'parentArea' }],
});
const classes = createClassRegistry([rack, slot, area, place('panel')]);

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

describe('roll-ups of nested Areas', () => {
  it('include every sub-Area, and follow an Area that moves', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const plant = await saved(repository, 'area', { name: 'Plant' });
    const line = await saved(repository, 'area', { name: 'Line', parentArea: [plant] });
    const cell = await saved(repository, 'area', { name: 'Cell', parentArea: [line] });
    const other = await saved(repository, 'area', { name: 'Other' });
    await saved(repository, 'rack', { name: 'R1', area: [cell] });
    await saved(repository, 'rack', { name: 'R2', area: [line] });
    const counts = async (scope: string) => (await repository.rollup('p1', scope)).counts;
    expect(await counts(plant)).toEqual({ rack: 2 });
    expect(await counts(line)).toEqual({ rack: 2 });
    expect(await counts(cell)).toEqual({ rack: 1 });
    expect(await counts('p1')).toEqual({ area: 4, rack: 2 });

    await repository.edit(cell, 'parentArea', [other]);
    expect(await counts(plant)).toEqual({ rack: 1 });
    expect(await counts(other)).toEqual({ rack: 1 });
    await repository.edit(line, 'parentArea', []);
    expect(await db.rollups.get(plant)).toBeUndefined();
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('stop at a cycle of Areas', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const a = await saved(repository, 'area', { name: 'A' });
    const b = await saved(repository, 'area', { name: 'B', parentArea: [a] });
    await repository.edit(a, 'parentArea', [b]);
    await saved(repository, 'rack', { name: 'R', area: [a] });
    expect((await repository.rollup('p1', a)).counts).toEqual({ rack: 1 });
    expect((await repository.rollup('p1', b)).counts).toEqual({ rack: 1 });
    expect(await repository.checkDerived('p1')).toEqual([]);
  });
});

describe('the consistency check', () => {
  it('reports rows that differ from a rebuild, changing nothing unless asked to repair', async () => {
    const db = testDatabase();
    const repository = repositoryOn(db);
    const s1 = await saved(repository, 'slot', { name: 'S1' });
    const r1 = await saved(repository, 'rack', { name: 'R1', area: ['a1'], slots: [s1] });
    expect(await repository.checkDerived('p1')).toEqual([]);

    await db.summaries.delete(s1);
    await db.summaries.update(r1, { name: 'Wrong' });
    await db.links.put({
      id: 'stray',
      projectId: 'p1',
      kind: 'reference',
      fromRecordId: 'x',
      fromPath: 'area',
      toRecordId: 'a9',
    });
    await db.rollups.delete('a1');
    const tampered = await derivedRows(db);
    const differences = [
      { store: 'links', id: 'stray', problem: 'unexpected' },
      { store: 'summaries', id: s1, problem: 'missing' },
      { store: 'summaries', id: r1, problem: 'different' },
      { store: 'rollups', id: 'a1', problem: 'missing' },
    ];
    expect(await repository.checkDerived('p1')).toEqual(differences);
    expect(await derivedRows(db)).toEqual(tampered);

    expect(await repository.checkDerived('p1', { repair: true })).toEqual(differences);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  /** One user action; record and slot choices are indexes into the records saved so far. */
  const action = fc.oneof(
    fc.record({
      kind: fc.constant('save' as const),
      classId: fc.constantFrom('rack', 'slot', 'area'),
      name: fc.constantFrom('', 'A', 'B'),
    }),
    fc.record({
      kind: fc.constant('edit' as const),
      target: fc.nat(),
      name: fc.constantFrom('', 'C'),
      place: fc.nat(),
      panel: fc.constantFrom([], ['pn1']),
      slots: fc.array(fc.nat(), { maxLength: 3 }),
      field: fc.nat(3),
    }),
    fc.constant({ kind: 'undo' as const }),
    fc.constant({ kind: 'redo' as const }),
    fc.record({ kind: fc.constant('override' as const), required: fc.boolean() }),
    fc.record({
      kind: fc.constant('delete' as const),
      target: fc.nat(),
      withChildren: fc.boolean(),
      clearFirst: fc.boolean(),
    }),
    fc.record({ kind: fc.constant('reassign' as const), target: fc.nat(), to: fc.nat() }),
  );

  it('finds the derived stores equal to a rebuild after any sequence of changes', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(action, { maxLength: 20 }), async (actions) => {
        const db = testDatabase();
        const repository = repositoryOn(db);
        const records: { id: string; classId: string }[] = [];
        for (const step of actions) {
          if (step.kind === 'save') {
            const id = await saved(repository, step.classId, { name: step.name });
            records.push({ id, classId: step.classId });
          } else if (step.kind === 'edit' && records.length > 0) {
            const target = records[step.target % records.length];
            if (target === undefined || (await repository.get(target.id))?.deleted !== false) {
              continue;
            }
            const idsOf = (classId: string) =>
              records.filter((r) => r.classId === classId).map((r) => r.id);
            const slotIds = idsOf('slot');
            const areaIds = idsOf('area');
            // An index past the end picks no Area.
            const place = [areaIds[step.place % (areaIds.length + 1)] ?? []].flat();
            const edits: [string, unknown][] =
              target.classId === 'rack'
                ? [
                    ['name', step.name],
                    ['area', place],
                    ['panel', step.panel],
                    [
                      'slots',
                      [...new Set(step.slots.flatMap((i) => slotIds[i % slotIds.length] ?? []))],
                    ],
                  ]
                : target.classId === 'area'
                  ? [
                      ['name', step.name],
                      ['parentArea', place],
                    ]
                  : [
                      ['name', step.name],
                      ['maker', step.name],
                    ];
            const [path, value] = edits[step.field % edits.length] ?? ['name', ''];
            await repository.edit(target.id, path, value);
          } else if (step.kind === 'undo') {
            await repository.undo('p1');
          } else if (step.kind === 'redo') {
            await repository.redo('p1');
          } else if (step.kind === 'override') {
            await repository.settings.setOverride('slot', 'maker', { required: step.required });
          } else if (step.kind === 'delete' || step.kind === 'reassign') {
            const target = records[step.target % records.length];
            if (target === undefined || (await repository.get(target.id))?.deleted !== false) {
              continue;
            }
            if (step.kind === 'delete') {
              if (step.clearFirst) await repository.reassign(target.id, undefined);
              await repository.delete(target.id, { withChildren: step.withChildren });
            } else {
              const others = [];
              for (const r of records) {
                const row = await repository.get(r.id);
                if (r.classId === target.classId && r.id !== target.id && row?.deleted === false) {
                  others.push(r.id);
                }
              }
              await repository.reassign(target.id, others[step.to % (others.length + 1)]);
            }
          }
        }
        expect(await repository.checkDerived('p1')).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });
});
