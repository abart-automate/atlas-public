/**
 * Phase 3 E1: a project at the size the app is built for, 1,000 devices with 10,000 photos, on
 * fake-indexeddb. Lists must read one page of summaries, thumbnails included, with one indexed
 * query and no record or media rows. Timings are printed for the write-up; fake-indexeddb is far
 * slower than a phone's IndexedDB, so they are an upper bound, not a target.
 */
import type { DBCore } from 'dexie';
import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS, naturalSortKey, type RecordEnvelope } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { MediaRow, SummaryRow } from './database.ts';
import { RecordRepository } from './record-repository.ts';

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

function device(index: number, photoIds: string[]): RecordEnvelope {
  return {
    id: `d-${String(index).padStart(4, '0')}`,
    projectId: PROJECT,
    classId: 'device',
    schemaVersion: CLASSES.get('device')?.version ?? 1,
    data: {
      name: `VFD-${String(index)}`,
      deviceFront: photoIds.slice(0, 1),
      partNumberPhoto: photoIds.slice(1, 2),
      otherMedia: photoIds.slice(2),
    },
    userData: {},
    createdAt: AT,
    createdBy: 'Scale',
    updatedAt: AT,
    updatedBy: 'Scale',
    deviceId: 'scale',
    stamps: {},
    deleted: false,
  };
}

function photo(recordId: string, slotPath: string, n: number): MediaRow {
  const id = `${recordId}-m${String(n)}`;
  return {
    id,
    projectId: PROJECT,
    recordId,
    slotPath,
    kind: 'image',
    mime: 'image/jpeg',
    fileName: `IMG_${String(n)}.JPG`,
    bytes: 3_000_000,
    width: 4032,
    height: 3024,
    capturedAt: AT,
    capturedBy: 'Scale',
    caption: '',
    blobKey: `${id}-blob`,
    thumbKey: `${id}-thumb`,
    createdAt: AT,
    updatedAt: AT,
    updatedBy: 'Scale',
    deviceId: 'scale',
    stamps: {},
    deleted: false,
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

    const records: RecordEnvelope[] = [];
    const media: MediaRow[] = [];
    for (let i = 1; i <= DEVICES; i++) {
      const recordId = `d-${String(i).padStart(4, '0')}`;
      const items = Array.from({ length: PHOTOS_PER_DEVICE }, (_, n) =>
        photo(recordId, n === 0 ? 'deviceFront' : n === 1 ? 'partNumberPhoto' : 'otherMedia', n),
      );
      media.push(...items);
      records.push(
        device(
          i,
          items.map((item) => item.id),
        ),
      );
    }
    let started = performance.now();
    await db.transaction('rw', db.records, db.media, async () => {
      await db.records.bulkAdd(records);
      await db.media.bulkAdd(media);
    });
    await repository.rebuildDerived(PROJECT);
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
