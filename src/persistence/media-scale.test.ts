/**
 * Phase 3 E1: a project at the size the app is built for, 1,000 devices with 10,000 photos, on
 * fake-indexeddb. Lists must read one page of summaries, thumbnails included, with one indexed
 * query and no record or media rows. Timings are printed for the write-up; fake-indexeddb is far
 * slower than a phone's IndexedDB, so they are an upper bound, not a target.
 */
import type { DBCore } from 'dexie';
import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS, naturalSortKey } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { SummaryRow } from './database.ts';
import { RecordRepository } from './record-repository.ts';
import { seedScaleProject } from './scale-project.ts';

const PROJECT = 'scale';
const DEVICES = 1_000;
const PHOTOS_PER_DEVICE = 10;
const PAGE = 50;
const AT = '2026-12-11T10:00:00.000Z';

/** Reads per table while `counting` is set, through a Dexie middleware. */
function readCounter() {
  const reads = new Map<string, number>();
  let counting = false;
  const middleware = {
    stack: 'dbcore' as const,
    name: 'readCounter',
    create: (down: DBCore): DBCore => ({
      ...down,
      table: (name) => {
        const table = down.table(name);
        const count = () => {
          if (counting) reads.set(name, (reads.get(name) ?? 0) + 1);
        };
        return {
          ...table,
          get: (req) => (count(), table.get(req)),
          getMany: (req) => (count(), table.getMany(req)),
          query: (req) => (count(), table.query(req)),
          openCursor: (req) => (count(), table.openCursor(req)),
          count: (req) => (count(), table.count(req)),
        };
      },
    }),
  };
  return {
    middleware,
    async during<T>(action: () => Promise<T>): Promise<T> {
      reads.clear();
      counting = true;
      try {
        return await action();
      } finally {
        counting = false;
      }
    },
    reads,
  };
}

describe('a project of 1,000 devices and 10,000 photos', () => {
  it('lists in pages of 50, in natural order with thumbnails, one indexed query each, as fast deep in the list', async () => {
    const counter = readCounter();
    const db = testDatabase();
    db.use(counter.middleware);
    const repository = new RecordRepository({
      db,
      session: testSession(),
      classes: CLASSES,
      migrations: MIGRATIONS,
    });

    let started = performance.now();
    await seedScaleProject(db, repository, {
      projectId: PROJECT,
      devices: DEVICES,
      photosPerDevice: PHOTOS_PER_DEVICE,
      at: AT,
      by: 'Scale',
      batch: DEVICES,
    });
    const seedMs = performance.now() - started;
    expect(await db.media.count()).toBe(DEVICES * PHOTOS_PER_DEVICE);
    expect(await db.summaries.count()).toBe(DEVICES);

    const names: string[] = [];
    const pageMs: number[] = [];
    let after: SummaryRow | undefined;
    for (let page = 0; page < DEVICES / PAGE; page++) {
      started = performance.now();
      const from = after;
      const rows = await counter.during(() =>
        repository.summaryPage(PROJECT, 'device', {
          ...(from === undefined ? {} : { after: from }),
          limit: PAGE,
        }),
      );
      after = rows.at(-1);
      pageMs.push(performance.now() - started);
      expect(rows).toHaveLength(PAGE);
      expect([...counter.reads.entries()]).toEqual([['summaries', 1]]);
      for (const row of rows) {
        // A Device's first media slot is partNumberPhoto (photo m1), so its thumbnail leads.
        expect(row.thumbKey).toBe(`${row.id}-m1-thumb`);
        names.push(row.name);
      }
    }
    expect(names).toHaveLength(DEVICES);
    expect(names.slice(0, 3)).toEqual(['VFD-1', 'VFD-2', 'VFD-3']);
    expect(names.at(-1)).toBe('VFD-1000');
    const keys = names.map(naturalSortKey);
    expect(keys).toEqual([...keys].sort());

    const sortedMs = [...pageMs].sort((a, b) => a - b);
    const median = sortedMs[Math.floor(sortedMs.length / 2)] ?? 0;
    const slowest = sortedMs.at(-1) ?? 0;
    // Keyset paging: the last pages cost about what the first do (an offset grew linearly).
    const firstHalf = pageMs.slice(1, pageMs.length / 2).reduce((a, b) => a + b, 0);
    const secondHalf = pageMs.slice(pageMs.length / 2).reduce((a, b) => a + b, 0);
    expect(secondHalf).toBeLessThan(firstHalf * 3 + 50);
    console.info(
      `E1 scale (fake-indexeddb): seed + rebuild ${seedMs.toFixed(0)} ms; ` +
        `page of ${String(PAGE)}: median ${median.toFixed(1)} ms, slowest ${slowest.toFixed(1)} ms`,
    );
    db.close();
  }, 120_000);
});

describe('seedScaleProject', () => {
  it('writes devices, photos and thumbnails in batches, with derived stores', async () => {
    const db = testDatabase();
    const repository = new RecordRepository({
      db,
      session: testSession(),
      classes: CLASSES,
      migrations: MIGRATIONS,
    });
    const progress: number[] = [];
    await seedScaleProject(db, repository, {
      projectId: 'small',
      devices: 5,
      photosPerDevice: 3,
      at: AT,
      by: 'Scale',
      batch: 2,
      thumbnail: (n) => new Blob([Uint8Array.of(n)], { type: 'image/jpeg' }),
      onProgress: (devices) => progress.push(devices),
    });
    expect(progress).toEqual([2, 4, 5]);
    expect(await db.records.count()).toBe(5);
    expect(await db.media.count()).toBe(15);
    expect(await db.blobs.count()).toBe(15);
    // Originals are not written (lists never read them), so each photo reports a missing blob.
    const problems = await repository.media.check('small');
    expect(problems.map((p) => p.problem)).toEqual(Array.from({ length: 15 }, () => 'missingBlob'));
    expect(await repository.checkDerived('small')).toEqual([]);
    const [first] = await repository.summaryPage('small', 'device', { limit: 1 });
    expect(first).toMatchObject({ name: 'VFD-1', thumbKey: 'd-0001-m1-thumb' });
    const thumb = await repository.media.blob('d-0001-m1-thumb');
    expect(thumb === undefined ? -1 : new Uint8Array(await thumb.arrayBuffer())[0]).toBe(1);
    db.close();
  });
});
