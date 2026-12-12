/**
 * The Phase 4 export device check (F2): seeds a full-size project into a database of its own,
 * exports it as ZIP parts staged in that database, clears the project, imports the parts back
 * and checks the dry run, the records, the media rows and every blob's bytes. The app's data is
 * never touched. Each step is timed; file contents are made from a fixed pattern, so the check
 * can tell a right file from a wrong one with nothing kept aside.
 *
 * `onStage` reports each import stage as it ends, so a run that stalls shows where.
 *
 * @packageDocumentation
 */
import { CLASSES, MIGRATIONS, type RecordEnvelope } from '../../domain/index.ts';
import {
  applyImport,
  dryRun,
  migrateImport,
  readImport,
  zipExport,
  DEFAULT_PART_BYTES,
  type ImportProgress,
  type ZipExport,
} from '../../io/index.ts';
import { uuidv7 } from 'uuidv7';
import { AtlasDatabase, type MediaRow } from '../../persistence/database.ts';
import { exportSnapshot } from '../../persistence/export-snapshot.ts';
import { stagedPartSink } from '../../persistence/export-staging.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { scaleProject } from '../../persistence/scale-project.ts';

/** The check's own database, deleted before each seed and by Clear. */
export const EXPORT_CHECK_DATABASE = 'controls-atlas-export-check';

const PROJECT = 'export-check';
const AT = '2026-12-12T00:00:00.000Z';
const BY = 'export-check';
const KIB = 1024;
const MIB = 1024 * KIB;

/** How big a check project is. */
export interface CheckSize {
  readonly devices: number;
  readonly photosPerDevice: number;
  /** Bytes of each device's first photo, as a real phone photo. */
  readonly fullBytes: number;
  /** Bytes of every other photo, and of every thumbnail. */
  readonly smallBytes: number;
  readonly partBytes: number;
}

/**
 * The full-size check (DECISIONS › Phase 4 planning, value 8): 1,000 devices, 1,000 photos of
 * 2 MB (about 2 GB) and 9,000 small ones, so the record count is full size and the ZIP has
 * several 500 MB parts.
 */
export const FULL_CHECK: CheckSize = {
  devices: 1000,
  photosPerDevice: 10,
  fullBytes: 2 * MIB,
  smallBytes: 20 * KIB,
  partBytes: DEFAULT_PART_BYTES,
};

/** A quick check: a tenth of the size, in 50 MB parts, so it still has several. */
export const QUICK_CHECK: CheckSize = { ...FULL_CHECK, devices: 100, partBytes: 50 * MIB };

/** Opens the check's database (a fresh one after {@link deleteCheckDatabase}). */
export function openCheckDatabase(): { db: AtlasDatabase; repository: RecordRepository } {
  const db = new AtlasDatabase(EXPORT_CHECK_DATABASE);
  const repository = new RecordRepository({
    db,
    session: { deviceId: BY, userName: BY, now: () => new Date().toISOString(), newId: uuidv7 },
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  return { db, repository };
}

/** Deletes the check's database: its project and staged parts. */
export async function deleteCheckDatabase(): Promise<void> {
  await AtlasDatabase.delete(EXPORT_CHECK_DATABASE);
}

/** A fixed pseudo-random pattern (xorshift32), long enough for the largest file. */
function pattern(bytes: number): Uint8Array {
  const words = new Uint32Array(Math.ceil(bytes / 4));
  let x = 2463534242;
  for (let index = 0; index < words.length; index++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    words[index] = x >>> 0;
  }
  return new Uint8Array(words.buffer);
}

/** Makes the bytes of each stored file: the pattern, starting with the file's own key. */
export class Contents {
  readonly #pattern: Uint8Array;

  constructor(size: CheckSize) {
    this.#pattern = pattern(Math.max(size.fullBytes, size.smallBytes));
  }

  /** The `bytes` bytes of the file stored at `key`. */
  of(key: string, bytes: number): Uint8Array<ArrayBuffer> {
    const content = this.#pattern.slice(0, bytes);
    content.set(new TextEncoder().encode(key).subarray(0, bytes));
    return content;
  }
}

/** The check project's records (the project first) and media rows, as seeded. */
export function checkProject(size: CheckSize): { records: RecordEnvelope[]; media: MediaRow[] } {
  const scale = scaleProject({
    projectId: PROJECT,
    devices: size.devices,
    photosPerDevice: size.photosPerDevice,
    at: AT,
    by: BY,
  });
  const media = scale.media.map((item, index): MediaRow => ({
    ...item,
    bytes: index % size.photosPerDevice === 0 ? size.fullBytes : size.smallBytes,
  }));
  const project: RecordEnvelope = {
    ...(scale.records[0] as RecordEnvelope),
    id: PROJECT,
    classId: 'project',
    schemaVersion: CLASSES.get('project')?.version ?? 1,
    data: { name: 'Export check' },
  };
  return { records: [project, ...scale.records], media };
}

/** Milliseconds since `started`, rounded. */
function since(started: number): number {
  return Math.round(performance.now() - started);
}

/** Every stored file of `item`: its original and its thumbnail, with their sizes. */
function filesOf(item: MediaRow, size: CheckSize): [key: string, bytes: number][] {
  return [
    [item.blobKey, item.bytes],
    ...(item.thumbKey === undefined ? [] : [[item.thumbKey, size.smallBytes] as [string, number]]),
  ];
}

/**
 * Writes the check project into `db` (expected empty) in batches, files included, then rebuilds
 * its derived stores. Returns the time taken and the bytes of files written.
 */
export async function seedCheck(
  db: AtlasDatabase,
  repository: RecordRepository,
  size: CheckSize,
  onProgress?: (devices: number) => void,
): Promise<{ ms: number; bytes: number }> {
  const started = performance.now();
  const contents = new Contents(size);
  const { records, media } = checkProject(size);
  const batch = 25;
  let bytes = 0;
  await db.records.put(records[0] as RecordEnvelope);
  for (let first = 0; first < size.devices; first += batch) {
    const devices = records.slice(1 + first, 1 + first + batch);
    const items = media.slice(first * size.photosPerDevice, (first + batch) * size.photosPerDevice);
    const blobs = items.flatMap((item) =>
      filesOf(item, size).map(([key, length]) => {
        bytes += length;
        return { key, blob: new Blob([contents.of(key, length)], { type: 'image/jpeg' }) };
      }),
    );
    await db.transaction('rw', db.records, db.media, db.blobs, async () => {
      await db.records.bulkPut(devices);
      await db.media.bulkPut(items);
      await db.blobs.bulkPut(blobs);
    });
    onProgress?.(Math.min(size.devices, first + batch));
  }
  await repository.rebuildDerived(PROJECT);
  return { ms: since(started), bytes };
}

/** Exports the check project as ZIP parts staged in `db`. */
export async function exportCheck(
  db: AtlasDatabase,
  size: CheckSize,
  exportId: string,
  onProgress?: (progress: { files: number; bytes: number; part: number }) => void,
): Promise<{ ms: number; exported: ZipExport }> {
  const started = performance.now();
  const snapshot = await exportSnapshot(db, { classes: CLASSES, migrations: MIGRATIONS }, PROJECT);
  if (!snapshot.ok) throw new Error(`No snapshot: ${snapshot.reason}`);
  const exported = await zipExport({
    snapshot: snapshot.snapshot,
    details: {
      exportId,
      appVersion: BY,
      exportedAt: new Date().toISOString(),
      exportedBy: BY,
      deviceId: BY,
    },
    readBlob: async (key) => (await db.blobs.get(key))?.blob,
    partBytes: size.partBytes,
    openPart: (part) => stagedPartSink(db, exportId, part),
    ...(onProgress === undefined ? {} : { onProgress }),
  });
  return { ms: since(started), exported };
}

/** Deletes the project from `db`: records, media, files, derived stores, history. Staged parts stay. */
export async function clearCheckProject(db: AtlasDatabase): Promise<void> {
  const tables = [
    db.records,
    db.media,
    db.blobs,
    db.links,
    db.summaries,
    db.rollups,
    db.history,
    db.userAttributes,
  ];
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((table) => table.clear()));
  });
}

/** What importing the parts found and how long each step took. */
export interface ImportCheck {
  readonly readMs: number;
  readonly dryRunMs: number;
  readonly applyMs: number;
  readonly newRecords: number;
  readonly mediaAdded: number;
  readonly problems: readonly string[];
}

/** Reads `exported`'s parts, runs the dry run and applies it to `db` through `repository`. */
export async function importCheck(
  db: AtlasDatabase,
  repository: RecordRepository,
  exported: ZipExport,
  onProgress?: ImportProgress,
  onStage?: (stage: 'read' | 'dry run' | 'apply', ms: number) => void,
  onApplyProgress?: ImportProgress,
): Promise<ImportCheck> {
  const schema = { classes: CLASSES, migrations: MIGRATIONS };
  let started = performance.now();
  const read = await readImport(
    exported.parts.map((part) => ({ name: part.fileName, blob: part.blob })),
    onProgress,
  );
  if (!read.ok) throw new Error(read.problems.map((problem) => problem.message).join('; '));
  const readMs = since(started);
  onStage?.('read', readMs);
  started = performance.now();
  const migrated = migrateImport(read.value.data, schema);
  if (!migrated.ok) {
    throw new Error(migrated.problems.map((problem) => problem.message).join('; '));
  }
  const run = await dryRun(db, schema, { ...read.value, data: migrated.data });
  const dryRunMs = since(started);
  onStage?.('dry run', dryRunMs);
  const problems = [
    ...run.problems,
    ...run.errors.map((error) => `${error.recordId} ${error.path}: ${error.message}`),
  ];
  if (!run.ready) throw new Error(`Dry run not ready: ${problems.join('; ') || 'ties to choose'}`);
  started = performance.now();
  await applyImport(repository, run, onApplyProgress);
  const applyMs = since(started);
  onStage?.('apply', applyMs);
  return {
    readMs,
    dryRunMs,
    applyMs,
    newRecords: run.records.filter((diff) => diff.kind === 'new').length,
    mediaAdded: run.media.added,
    problems,
  };
}

/** What the database holds after the import, against the project as seeded. */
export interface VerifyCheck {
  readonly ms: number;
  readonly records: number;
  readonly media: number;
  readonly files: number;
  /** The first differences found (at most {@link PROBLEM_LIMIT}); none when all match. */
  readonly problems: readonly string[];
}

/** The most differences {@link verifyCheck} lists. */
export const PROBLEM_LIMIT = 10;

/** Whether `a` and `b` hold the same JSON values, whatever their keys' order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && same(left[key], right[key]))
  );
}

/** Whether `blob` holds exactly `expected`. */
async function holds(blob: Blob | undefined, expected: Uint8Array): Promise<boolean> {
  if (blob?.size !== expected.length) return false;
  const actual = new Uint8Array(await blob.arrayBuffer());
  return actual.every((byte, index) => byte === expected[index]);
}

/** Compares `db` with the check project as seeded: every record, media row and file's bytes. */
export async function verifyCheck(
  db: AtlasDatabase,
  size: CheckSize,
  onProgress?: (files: number) => void,
): Promise<VerifyCheck> {
  const started = performance.now();
  const expected = checkProject(size);
  const problems: string[] = [];
  const problem = (text: string) => {
    if (problems.length < PROBLEM_LIMIT) problems.push(text);
  };

  const records = new Map((await db.records.toArray()).map((row) => [row.id, row]));
  if (records.size !== expected.records.length) {
    problem(`${String(records.size)} records, expected ${String(expected.records.length)}`);
  }
  for (const record of expected.records) {
    if (!same(records.get(record.id), record)) problem(`Record ${record.id} differs`);
  }
  const media = new Map((await db.media.toArray()).map((row) => [row.id, row]));
  if (media.size !== expected.media.length) {
    problem(`${String(media.size)} media rows, expected ${String(expected.media.length)}`);
  }
  for (const item of expected.media) {
    if (!same(media.get(item.id), item)) problem(`Media row ${item.id} differs`);
  }

  const contents = new Contents(size);
  const files = expected.media.flatMap((item) => filesOf(item, size));
  const stored = await db.blobs.count();
  if (stored !== files.length) {
    problem(`${String(stored)} files, expected ${String(files.length)}`);
  }
  for (const [index, [key, bytes]] of files.entries()) {
    const row = await db.blobs.get(key);
    if (!(await holds(row?.blob, contents.of(key, bytes)))) problem(`File ${key} differs`);
    if ((index + 1) % 500 === 0) onProgress?.(index + 1);
  }
  return {
    ms: since(started),
    records: records.size,
    media: media.size,
    files: stored,
    problems,
  };
}
