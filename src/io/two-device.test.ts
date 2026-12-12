/**
 * Two phones, one project (Phase 4 D2): A and B start from the same export, then edit, delete,
 * add records, media and custom fields apart, exchange exports both ways and must end equal,
 * derived stores included. Their clocks share one counter, so every write has its own time and
 * the newer edit of a field wins on both phones.
 */
import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS, type RecordEnvelope } from '../domain/index.ts';
import { testDatabase, testSession } from '../persistence/__fixtures__/test-database.ts';
import type { AtlasDatabase } from '../persistence/database.ts';
import { exportSnapshot } from '../persistence/export-snapshot.ts';
import { RecordRepository } from '../persistence/record-repository.ts';
import { SAMPLE_DETAILS } from './__fixtures__/sample-export.ts';
import { applyImport } from './apply-import.ts';
import { dryRun, type DryRun } from './dry-run.ts';
import { migrateImport } from './migrate-import.ts';
import { readImport, type PickedFile } from './read-import.ts';
import { zipExport } from './zip-export.ts';

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const BASE = '2026-12-12T09:00:00.000Z';

/** One phone: its database and a repository whose clock is the shared `tick`. */
interface Phone {
  readonly name: string;
  readonly db: AtlasDatabase;
  readonly repository: RecordRepository;
}

function phones(): [Phone, Phone] {
  let tick = 0;
  const now = () => new Date(Date.parse(BASE) + 1000 * ++tick).toISOString();
  return (['a', 'b'] as const).map((name) => {
    const db = testDatabase();
    let id = 0;
    const session = testSession({
      deviceId: `device-${name}`,
      userName: name === 'a' ? 'Ann' : 'Ben',
      now,
      newId: () => `${name}-${String(++id)}`,
    });
    return { name, db, repository: new RecordRepository({ db, session, ...schema }) };
  }) as [Phone, Phone];
}

function stored(id: string, classId: string, data: Record<string, unknown>): RecordEnvelope {
  const stamps = Object.fromEntries(Object.keys(data).map((path) => [path, BASE]));
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data,
    userData: {},
    createdAt: BASE,
    createdBy: 'Ann',
    updatedAt: BASE,
    updatedBy: 'Ann',
    deviceId: 'device-a',
    stamps,
    deleted: false,
  };
}

/** The project as it is first shared: a project, an Area, a Panel and two Devices. */
const START = [
  stored('p1', 'project', { name: 'Plant 1' }),
  stored('a1', 'area', { name: 'Line 1' }),
  stored('pn1', 'panel', { name: 'MCP-1', area: ['a1'] }),
  stored('d1', 'device', { name: 'VFD', area: ['a1'], panel: ['pn1'] }),
  stored('d2', 'device', { name: 'Sensor', area: ['a1'], panel: ['pn1'] }),
];

/** `from`'s export of the project, as the files the other phone would pick. */
async function exportOf(from: Phone): Promise<PickedFile[]> {
  const snapshot = await exportSnapshot(from.db, schema, 'p1');
  if (!snapshot.ok) throw new Error(snapshot.reason);
  const exported = await zipExport({
    snapshot: snapshot.snapshot,
    details: { ...SAMPLE_DETAILS, deviceId: `device-${from.name}` },
    readBlob: async (key) => (await from.db.blobs.get(key))?.blob,
    partBytes: 4000,
  });
  expect(exported.missing).toEqual([]);
  return exported.parts.map((part) => ({ name: part.fileName, blob: part.blob }));
}

/** Reads `files` and runs the dry run on `to`. */
async function dryRunOf(files: PickedFile[], to: Phone): Promise<DryRun> {
  const read = await readImport(files);
  if (!read.ok) throw new Error(JSON.stringify(read.problems));
  const migrated = migrateImport(read.value.data, schema);
  if (!migrated.ok) throw new Error(JSON.stringify(migrated.problems));
  return dryRun(to.db, schema, { ...read.value, data: migrated.data });
}

/** Imports `files` into `to`, as confirming the dry run does. */
async function importInto(files: PickedFile[], to: Phone): Promise<DryRun> {
  const run = await dryRunOf(files, to);
  expect(run.problems).toEqual([]);
  expect(run.ties).toEqual([]);
  expect(run.ready).toBe(true);
  await applyImport(to.repository, run);
  return run;
}

const idOf = (attribute: unknown) =>
  typeof attribute === 'object' && attribute !== null && 'id' in attribute
    ? String(attribute.id)
    : '';

/** Everything a phone holds for the project, in a stable order, blobs as bytes. */
async function contents(phone: Phone) {
  const { db } = phone;
  const blobs = await db.blobs.orderBy('key').toArray();
  return {
    records: await db.records.orderBy('id').toArray(),
    media: await db.media.orderBy('id').toArray(),
    blobs: await Promise.all(
      blobs.map(async ({ key, blob }) => [key, [...new Uint8Array(await blob.arrayBuffer())]]),
    ),
    // Custom field definitions match as a set: each phone keeps its own order and labels
    // (DECISIONS › Custom field definitions on import), checked apart below.
    userAttributes: (await db.userAttributes.orderBy('classId').toArray()).map((row) => ({
      classId: row.classId,
      attributes: [...row.attributes].sort((x, y) => idOf(x).localeCompare(idOf(y))),
    })),
    links: await db.links.orderBy('id').toArray(),
    summaries: await db.summaries.orderBy('id').toArray(),
    rollups: await db.rollups.orderBy('scopeId').toArray(),
  };
}

function photo(bytes: number[]) {
  return {
    file: new Blob([Uint8Array.from(bytes)], { type: 'image/jpeg' }),
    fileName: 'IMG.JPG',
    thumbnail: new Blob([Uint8Array.of(...bytes, 9)], { type: 'image/jpeg' }),
    width: 400,
    height: 300,
  };
}

/** The result of a write that must succeed. */
async function ok<T extends { readonly ok: boolean }>(
  result: Promise<T>,
): Promise<Extract<T, { readonly ok: true }>> {
  const done = await result;
  if (!done.ok) throw new Error(JSON.stringify(done));
  // `ok` is true here, which is what the Extract names.
  return done as Extract<T, { readonly ok: true }>;
}

describe('two phones exchanging exports', () => {
  it('end equal after editing, deleting and adding apart', async () => {
    const [a, b] = phones();
    await a.db.records.bulkPut(START);
    await a.repository.rebuildDerived('p1');
    await importInto(await exportOf(a), b);
    expect(await contents(b)).toEqual(await contents(a));

    // Apart: each change gets the next tick of the shared clock.
    await ok(a.repository.edit('d1', 'name', 'VFD-A'));
    await ok(b.repository.edit('d1', 'name', 'VFD-B')); // newer: wins on both
    await ok(b.repository.edit('d1', 'manufacturer', 'Siemens'));
    await ok(a.repository.edit('d1', 'notes', 'Fan noisy'));
    await ok(a.repository.edit('d2', 'notes', 'Checked'));
    await ok(b.repository.delete('d2')); // newer than A's note: stays deleted
    await ok(b.repository.edit('pn1', 'notes', 'Door sticks'));
    await ok(a.repository.edit('pn1', 'notes', 'Door fixed')); // newer: wins on both

    await a.repository.settings.saveUserAttribute('device', {
      id: 'torque',
      type: 'text',
      label: 'Torque',
    });
    await b.repository.settings.saveUserAttribute('device', {
      id: 'colour',
      type: 'text',
      label: 'Colour',
    });
    await ok(a.repository.edit('d1', 'userData.torque', '12 Nm'));
    await ok(b.repository.edit('d1', 'userData.colour', 'Grey'));

    const fromA = await ok(a.repository.media.add('d1', 'deviceFront', photo([1, 2, 3])));
    await a.repository.media.caption(fromA.item.id, 'Front');
    const draft = b.repository.newDraft('p1', 'device');
    await ok(b.repository.save({ ...draft, data: { ...draft.data, name: 'HMI', area: ['a1'] } }));
    await ok(b.repository.media.add(draft.id, 'deviceFront', photo([4, 5])));

    // Exchange: both export, then each imports the other's.
    const exportA = await exportOf(a);
    const exportB = await exportOf(b);
    const intoB = await importInto(exportA, b);
    const intoA = await importInto(exportB, a);
    expect(intoA.records.map((diff) => [diff.id, diff.kind]).sort()).toEqual([
      [draft.id, 'new'],
      ['d1', 'changed'],
      ['d2', 'deleted'],
    ]);
    expect(intoB.records.map((diff) => [diff.id, diff.kind]).sort()).toEqual([
      ['d1', 'changed'],
      ['d2', 'changed'], // A's note reaches B's deleted copy
      ['pn1', 'changed'],
    ]);

    const endA = await contents(a);
    expect(await contents(b)).toEqual(endA);
    const record = (id: string) => endA.records.find((row) => row.id === id);
    expect(record('d1')).toMatchObject({
      data: { name: 'VFD-B', manufacturer: 'Siemens', notes: 'Fan noisy' },
      userData: { torque: '12 Nm', colour: 'Grey' },
    });
    expect(record('d2')).toMatchObject({ deleted: true, data: { notes: 'Checked' } });
    expect(record('pn1')?.data).toMatchObject({ notes: 'Door fixed' });
    expect(endA.media.map((item) => [item.recordId, item.caption, item.deleted])).toEqual(
      expect.arrayContaining([
        ['d1', 'Front', false],
        [draft.id, '', false],
      ]),
    );
    const order = async (phone: Phone) =>
      ((await phone.db.userAttributes.get('device'))?.attributes ?? []).map(idOf);
    expect(await order(a)).toEqual(['torque', 'colour']);
    expect(await order(b)).toEqual(['colour', 'torque']);
    for (const phone of [a, b]) {
      expect(await phone.repository.checkDerived('p1')).toEqual([]);
      expect(await phone.repository.media.check('p1')).toEqual([]);
      expect(await phone.db.history.count()).toBe(0);
    }

    // Each phone importing its own export again changes nothing.
    for (const phone of [a, b]) {
      const again = await dryRunOf(await exportOf(phone), phone);
      expect(again.records).toEqual([]);
      expect(again.media).toEqual({ added: 0, addedBytes: 0, notIncluded: 0, changed: 0 });
      expect(again.attributeChanges).toEqual([]);
      expect(again.ready).toBe(true);
    }
  });
});
