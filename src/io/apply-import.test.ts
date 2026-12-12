import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from '../persistence/__fixtures__/test-database.ts';
import type { AtlasDatabase } from '../persistence/database.ts';
import { exportSnapshot } from '../persistence/export-snapshot.ts';
import { RecordRepository } from '../persistence/record-repository.ts';
import {
  sampleItem,
  sampleRecord,
  sampleSnapshot,
  SAMPLE_BLOBS,
  SAMPLE_DETAILS,
} from './__fixtures__/sample-export.ts';
import { applyImport } from './apply-import.ts';
import { dryRun } from './dry-run.ts';
import { migrateImport } from './migrate-import.ts';
import { readImport } from './read-import.ts';
import { jsonExport } from './json-export.ts';
import { zipExport } from './zip-export.ts';

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const repositoryOn = (db: AtlasDatabase) =>
  new RecordRepository({ db, session: testSession(), ...schema });

/** A phone holding the sample project, records, media, blobs and custom fields. */
async function samplePhone(): Promise<AtlasDatabase> {
  const db = testDatabase();
  const snapshot = sampleSnapshot();
  await db.records.bulkPut([...snapshot.records]);
  await db.media.bulkPut([...snapshot.media]);
  await db.blobs.bulkPut(
    [...SAMPLE_BLOBS]
      .filter(([key]) => !key.endsWith('-gone'))
      .map(([key, blob]) => ({ key, blob })),
  );
  await db.userAttributes.put({
    classId: 'device',
    attributes: [...(snapshot.userAttributes['device'] ?? [])],
  });
  return db;
}

/** Exports `from` as ZIP parts and runs every import step up to the dry run on `to`. */
async function zipToDryRun(from: AtlasDatabase, to: AtlasDatabase, partBytes = 5000) {
  const snapshot = await exportSnapshot(from, schema, 'p1');
  if (!snapshot.ok) throw new Error(snapshot.reason);
  const exported = await zipExport({
    snapshot: snapshot.snapshot,
    details: SAMPLE_DETAILS,
    readBlob: async (key) => (await from.blobs.get(key))?.blob,
    partBytes,
  });
  const read = await readImport(
    exported.parts.map((part) => ({ name: part.fileName, blob: part.blob })),
  );
  if (!read.ok) throw new Error(JSON.stringify(read.problems));
  const migrated = migrateImport(read.value.data, schema);
  if (!migrated.ok) throw new Error(JSON.stringify(migrated.problems));
  return dryRun(to, schema, { ...read.value, data: migrated.data });
}

async function bytes(blob: Blob | undefined): Promise<number[]> {
  return [...new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0))];
}

describe('applyImport', () => {
  it('round-trips a project through ZIP parts into an empty phone', async () => {
    const from = await samplePhone();
    const to = testDatabase();
    const run = await zipToDryRun(from, to);
    expect(run.ready).toBe(true);
    await applyImport(repositoryOn(to), run);

    expect(await to.records.orderBy('id').toArray()).toEqual(
      await from.records.orderBy('id').toArray(),
    );
    expect(await to.media.orderBy('id').toArray()).toEqual(
      await from.media.orderBy('id').toArray(),
    );
    expect(await to.userAttributes.toArray()).toEqual(await from.userAttributes.toArray());
    const keys = await from.blobs.toCollection().primaryKeys();
    expect(await to.blobs.toCollection().primaryKeys()).toEqual(keys);
    for (const key of keys) {
      expect(await bytes((await to.blobs.get(key))?.blob)).toEqual(
        await bytes((await from.blobs.get(key))?.blob),
      );
    }
    expect(await to.summaries.count()).toBe(2);
    expect(await repositoryOn(to).checkDerived('p1')).toEqual([]);
  });

  it('stores blobs in batches, as copies, and reports the bytes stored', async () => {
    const from = await samplePhone();
    const to = testDatabase();
    const run = await zipToDryRun(from, to);
    const sizes = run.writes.blobs.map(([, blob]) => blob.size);
    const total = sizes.reduce((sum, size) => sum + size, 0);
    const progress: number[] = [];
    await repositoryOn(to).applyImport(run.projectId, run.writes, {
      batchBytes: 1,
      onProgress: (p) => {
        expect(p.total).toBe(total);
        progress.push(p.bytes);
      },
    });
    // One blob per batch with a 1-byte batch size.
    expect(progress).toHaveLength(sizes.length);
    expect(progress.at(-1)).toBe(total);
    for (const [key, blob] of run.writes.blobs) {
      const stored = (await to.blobs.get(key))?.blob;
      expect(await bytes(stored)).toEqual(await bytes(blob));
    }
  });

  it('reports progress through applyImport, and none when every blob is already stored', async () => {
    const from = await samplePhone();
    const to = testDatabase();
    const run = await zipToDryRun(from, to);
    const seen: number[] = [];
    await applyImport(repositoryOn(to), run, (p) => seen.push(p.bytes));
    expect(seen.length).toBeGreaterThan(0);
    const again: number[] = [];
    await applyImport(repositoryOn(to), run, (p) => again.push(p.bytes));
    expect(again).toEqual([]);
  });

  it('round-trips through a JSON export, without the media bytes', async () => {
    const from = await samplePhone();
    const snapshot = await exportSnapshot(from, schema, 'p1');
    if (!snapshot.ok) throw new Error(snapshot.reason);
    const file = await jsonExport(snapshot.snapshot, SAMPLE_DETAILS);
    const read = await readImport([{ name: file.fileName, blob: new Blob([file.text]) }]);
    if (!read.ok) throw new Error('read');
    const to = testDatabase();
    const run = await dryRun(to, schema, read.value);
    expect(run.media).toMatchObject({ added: 0, notIncluded: 3 });
    await applyImport(repositoryOn(to), run);
    expect(await to.records.orderBy('id').toArray()).toEqual(
      await from.records.orderBy('id').toArray(),
    );
    expect(await to.blobs.count()).toBe(0);
  });

  it('merges into a phone with its own changes, clears undo history and keeps stored blobs', async () => {
    const to = await samplePhone();
    const repository = repositoryOn(to);
    const edited = await repository.edit('d1', 'notes', 'Checked');
    expect(edited.ok).toBe(true);
    expect(await to.history.count()).toBe(1);
    const from = await samplePhone();
    await from.records.put(
      sampleRecord(
        'd1',
        'device',
        { name: 'VFD 7' },
        { stamps: { name: '2027-01-01T00:00:00.000Z' } },
      ),
    );
    await from.media.put(sampleItem('extra'));
    await from.blobs.put({ key: 'blob-extra', blob: new Blob(['new']) });
    await from.blobs.put({ key: 'thumb-extra', blob: new Blob(['t']) });
    // Blobs never change, so a key already stored here keeps its bytes.
    await to.blobs.put({ key: 'blob-extra', blob: new Blob(['kept']) });
    const run = await zipToDryRun(from, to);
    expect(run.records.map((diff) => [diff.id, diff.kind])).toEqual([['d1', 'changed']]);
    await applyImport(repository, run);
    expect((await to.records.get('d1'))?.data).toMatchObject({ name: 'VFD 7', notes: 'Checked' });
    expect(await to.history.count()).toBe(0);
    expect(await bytes((await to.blobs.get('blob-extra'))?.blob)).toEqual([
      ...new TextEncoder().encode('kept'),
    ]);
    expect(await bytes((await to.blobs.get('thumb-extra'))?.blob)).toEqual([
      ...new TextEncoder().encode('t'),
    ]);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('refuses a dry run that is not ready, and leaves the data as it was on failure', async () => {
    const to = await samplePhone();
    const run = await zipToDryRun(await samplePhone(), to);
    await expect(applyImport(repositoryOn(to), { ...run, ready: false })).rejects.toThrow(
      'not ready',
    );
    const records = await to.records.toArray();
    const broken = {
      ...run,
      writes: {
        ...run.writes,
        records: [sampleRecord('new1', 'device', { name: 'New' })],
        media: [{ ...sampleItem('bad'), id: undefined as unknown as string }],
      },
    };
    await expect(applyImport(repositoryOn(to), broken)).rejects.toThrow();
    expect(await to.records.toArray()).toEqual(records);
  });
});
