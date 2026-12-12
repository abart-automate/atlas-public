import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../../domain/index.ts';
import { testDatabase, testSession } from '../../persistence/__fixtures__/test-database.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import {
  checkProject,
  clearCheckProject,
  Contents,
  exportCheck,
  importCheck,
  seedCheck,
  verifyCheck,
  type CheckSize,
} from './export-check.ts';

/** Small enough for a unit test, still in several parts. */
const TINY: CheckSize = {
  devices: 6,
  photosPerDevice: 3,
  fullBytes: 4096,
  smallBytes: 200,
  partBytes: 9000,
};

function phone() {
  const db = testDatabase();
  const repository = new RecordRepository({
    db,
    session: testSession(),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  return { db, repository };
}

describe('export device check', () => {
  it('makes each file from its key, the same every time', () => {
    const contents = new Contents(TINY);
    const one = contents.of('d-0001-m0-blob', 4096);
    expect(one).toHaveLength(4096);
    expect(new TextDecoder().decode(one.subarray(0, 14))).toBe('d-0001-m0-blob');
    expect(new Contents(TINY).of('d-0001-m0-blob', 4096)).toEqual(one);
    expect(contents.of('d-0002-m0-blob', 4096)).not.toEqual(one);
    expect(contents.of('abc', 2)).toEqual(new TextEncoder().encode('ab'));
  });

  it('seeds, exports in parts, clears, imports and finds everything as seeded', async () => {
    const { db, repository } = phone();
    const seeded = await seedCheck(db, repository, TINY);
    const project = checkProject(TINY);
    expect(seeded.bytes).toBe(6 * 4096 + (6 * 3 * 2 - 6) * 200);
    expect(await db.records.count()).toBe(7);

    const { exported } = await exportCheck(db, TINY, 'e1');
    expect(exported.parts.length).toBeGreaterThan(2);
    expect(exported.missing).toEqual([]);
    expect(await db.exportStaging.count()).toBeGreaterThan(0);

    await clearCheckProject(db);
    expect(await db.records.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);

    const imported = await importCheck(db, repository, exported);
    expect(imported).toMatchObject({
      newRecords: project.records.length,
      mediaAdded: project.media.length,
      problems: [],
    });

    const verified = await verifyCheck(db, TINY);
    expect(verified).toMatchObject({ records: 7, media: 18, files: 36, problems: [] });
    expect(await repository.checkDerived('export-check')).toEqual([]);
  });

  it('reports a file with other bytes, a missing row and a changed record', async () => {
    const { db, repository } = phone();
    await seedCheck(db, repository, TINY);
    await db.blobs.put({ key: 'd-0002-m1-thumb', blob: new Blob(['wrong']) });
    await db.media.delete('d-0003-m2');
    await db.records.update('d-0004', { deleted: true });
    const verified = await verifyCheck(db, TINY);
    expect(verified.problems).toEqual([
      'Record d-0004 differs',
      '17 media rows, expected 18',
      'Media row d-0003-m2 differs',
      'File d-0002-m1-thumb differs',
    ]);
  });
});
