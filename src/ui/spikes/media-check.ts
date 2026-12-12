/**
 * The Phase 3 media device check (E2), import part: saves picked files through the real media
 * pipeline (prepare, then `repository.media.add`) into a database of its own, then reads each one
 * back and compares it with the source, byte for byte. The app's data is never touched.
 *
 * @packageDocumentation
 */
import { uuidv7 } from 'uuidv7';
import { CLASSES, MIGRATIONS } from '../../domain/index.ts';
import { AtlasDatabase } from '../../persistence/database.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { BROWSER_DECODERS } from '../media/decoders.ts';
import { ClipRecording, type ClipKind } from '../media/clip-recording.ts';
import { startBrowserRecorder, type StartRecorder } from '../media/media-recorders.ts';
import { FullResCapture } from '../media/full-res-capture.ts';
import { importFiles } from '../media/import-files.ts';
import { RapidCapture, type RapidCamera } from '../media/rapid-capture.ts';
import type { SaveOutcome } from '../media/save-to-slot.ts';
import type { ResultRow } from './results-panel.tsx';

/** The check's own database, deleted by {@link clearMediaCheck}. */
export const MEDIA_CHECK_DATABASE = 'controls-atlas-media-check';

const PROJECT = 'media-check';

/** The Area class's slot that takes any media. */
const SLOT = 'otherMedia';

function openRepository(): { db: AtlasDatabase; repository: RecordRepository } {
  const db = new AtlasDatabase(MEDIA_CHECK_DATABASE);
  const repository = new RecordRepository({
    db,
    session: {
      deviceId: 'media-check',
      userName: 'Media check',
      now: () => new Date().toISOString(),
      newId: uuidv7,
    },
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  return { db, repository };
}

/**
 * The check's Area, found or made by the first caller. The page's sessions open at once (Full-res
 * with the page, import on a tap), so without this each could make an Area of its own and the
 * check would read one while files went to another. Reset by {@link clearMediaCheck}.
 */
let areaLookup: Promise<string> | undefined;

/** The check's Area record ID, made on first use. */
function checkArea(repository: RecordRepository): Promise<string> {
  areaLookup ??= findOrMakeArea(repository).catch((error: unknown) => {
    areaLookup = undefined;
    throw error;
  });
  return areaLookup;
}

/** Finds the check's Area, or makes it. */
async function findOrMakeArea(repository: RecordRepository): Promise<string> {
  const [existing] = await repository.list(PROJECT, 'area');
  if (existing !== undefined) return existing.id;
  const draft = repository.newDraft(PROJECT, 'area');
  const saved = await repository.save({ ...draft, data: { ...draft.data, name: 'Media check' } });
  if (!saved.ok) throw new Error(saved.errors.map((e) => e.message).join('; '));
  return draft.id;
}

/** SHA-256 of `blob`, as hex. */
async function digest(blob: Blob): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `width×height` of a stored thumbnail, decoded the way the app will show it. */
async function thumbnailSize(blob: Blob | undefined): Promise<string> {
  if (blob === undefined) return 'none';
  const picture = await BROWSER_DECODERS.image(blob);
  if (picture === undefined) return 'undecodable';
  picture.close();
  return `${String(picture.width)}×${String(picture.height)}`;
}

/** Where the SHA-256 of each saved original is kept, by media ID, to check after a relaunch. */
const DIGESTS_KEY = 'controls-atlas-media-check-digests';

/** The digests remembered so far. */
function rememberedDigests(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DIGESTS_KEY) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Remembers the digest of a saved original that matched its source. */
function rememberDigest(id: string, value: string): void {
  localStorage.setItem(DIGESTS_KEY, JSON.stringify({ ...rememberedDigests(), [id]: value }));
}

/**
 * The result row for one saved file: its stored original compared byte for byte with `source`,
 * pixel size, duration, thumbnail, capture time and warnings.
 */
async function verifyRow(
  repository: RecordRepository,
  outcome: SaveOutcome,
  source: File | undefined,
  saveMs: number,
): Promise<ResultRow> {
  const base: ResultRow = {
    file: outcome.fileName,
    type: source?.type ?? '',
    sourceBytes: source?.size ?? 0,
    saveMs,
  };
  if (!outcome.ok) return { ...base, ok: false, error: outcome.error };
  const { item } = outcome;
  const stored = await repository.media.blob(item.blobKey);
  const storedDigest = stored === undefined ? undefined : await digest(stored);
  const sameBytes =
    storedDigest !== undefined && source !== undefined && storedDigest === (await digest(source));
  if (sameBytes) rememberDigest(item.id, storedDigest);
  return {
    ...base,
    ok: sameBytes,
    storedBytes: stored?.size ?? 0,
    sameBytes,
    size: item.width === undefined ? 'unknown' : `${String(item.width)}×${String(item.height)}`,
    durationSec: item.durationSec ?? null,
    thumbnail: await thumbnailSize(
      item.thumbKey === undefined ? undefined : await repository.media.blob(item.thumbKey),
    ),
    capturedAt: item.capturedAt,
    orientation: item.orientation ?? null,
    warnings: outcome.warnings.map((w) => w.message).join('; '),
  };
}

/**
 * Imports `files` into the check's Area and checks each stored original against its source.
 * One row per file.
 */
export async function importAndVerify(files: readonly File[]): Promise<ResultRow[]> {
  const { db, repository } = openRepository();
  try {
    const areaId = await checkArea(repository);
    const saveMs: number[] = [];
    let last = performance.now();
    const outcomes = await importFiles(repository, areaId, SLOT, files, {
      onProgress: () => {
        const now = performance.now();
        saveMs.push(Math.round(now - last));
        last = now;
      },
    });
    const rows: ResultRow[] = [];
    for (const [index, outcome] of outcomes.entries()) {
      rows.push(await verifyRow(repository, outcome, files[index], saveMs[index] ?? 0));
    }
    return rows;
  } finally {
    db.close();
  }
}

/** A Full-res capture session on the check's Area, open until {@link FullResCheck.close}. */
export interface FullResCheck {
  /** The `accept` value for the camera input. */
  readonly accept: string;
  /** Saves what the camera returned and checks it; one row per shot (none if cancelled). */
  shoot(files: readonly File[]): Promise<ResultRow[]>;
  /** Closes the check's database. */
  close(): void;
}

/** Starts Full-res capture ("Take another") into the check's Area. */
export async function startFullResCheck(): Promise<FullResCheck> {
  const { db, repository } = openRepository();
  try {
    const capture = await FullResCapture.open(repository, await checkArea(repository), SLOT);
    return {
      accept: capture.accept,
      async shoot(files) {
        const started = performance.now();
        const outcomes = await capture.saveShot(files);
        const ms = Math.round((performance.now() - started) / Math.max(outcomes.length, 1));
        const rows: ResultRow[] = [];
        for (const [index, outcome] of outcomes.entries()) {
          rows.push({
            mode: 'full-res',
            ...(await verifyRow(repository, outcome, files[index], ms)),
          });
        }
        return rows;
      },
      close: () => {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

/** A Rapid capture session on the check's Area, open until {@link RapidCheck.close}. */
export interface RapidCheck {
  /** Whether the shutter may be pressed now. */
  canShoot(): boolean;
  /** Takes a shot, saves it and checks it against the camera's bytes. */
  shoot(): Promise<ResultRow>;
  /** Waits for every shot to be saved, then closes the check's database. */
  close(): Promise<void>;
}

/** Starts Rapid capture from `camera` into the check's Area. */
export async function startRapidCheck(camera: RapidCamera): Promise<RapidCheck> {
  const { db, repository } = openRepository();
  // The camera's own bytes, in shot order (shots are taken one at a time), to compare with what
  // was stored; a failed shot keeps its place.
  const taken: (Blob | undefined)[] = [];
  const recording: RapidCamera = {
    shoot: async () => {
      try {
        const blob = await camera.shoot();
        taken.push(blob);
        return blob;
      } catch (error) {
        taken.push(undefined);
        throw error;
      }
    },
  };
  try {
    const capture = await RapidCapture.open(repository, await checkArea(repository), SLOT, {
      camera: recording,
    });
    let shotCount = 0;
    /** Shots still being saved or checked; close waits for them before closing the database. */
    const inFlight = new Set<Promise<ResultRow>>();
    const shootAndVerify = async (): Promise<ResultRow> => {
      const index = shotCount;
      shotCount += 1;
      const started = performance.now();
      const outcome = await capture.shoot();
      const ms = Math.round(performance.now() - started);
      const blob = taken[index];
      const source =
        blob === undefined ? undefined : new File([blob], outcome.fileName, { type: blob.type });
      return { mode: 'rapid', ...(await verifyRow(repository, outcome, source, ms)) };
    };
    return {
      canShoot: () => capture.canShoot,
      shoot() {
        const shot = shootAndVerify().finally(() => inFlight.delete(shot));
        inFlight.add(shot);
        return shot;
      },
      async close() {
        await Promise.allSettled([...inFlight]);
        await capture.whenIdle();
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * One recording (voice note or video) into the check's Area: start, then stop (saved and checked)
 * or cancel.
 */
export interface ClipCheck {
  /** Stops, saves and checks the recording against the recorder's bytes; closes the database. */
  stop(): Promise<ResultRow>;
  /** Throws the recording away and closes the database. */
  cancel(): void;
}

/** Opens the microphone (and camera) and starts a recording of `kind` into the check's Area. */
export async function startClipCheck(
  kind: ClipKind,
  start: StartRecorder = startBrowserRecorder,
): Promise<ClipCheck> {
  const { db, repository } = openRepository();
  let recorded: Blob | undefined;
  const recording: StartRecorder = async () => {
    const recorder = await start();
    return {
      stop: async () => {
        recorded = await recorder.stop();
        return recorded;
      },
      cancel: () => {
        recorder.cancel();
      },
    };
  };
  try {
    const session = await ClipRecording.open(repository, await checkArea(repository), SLOT, {
      kind,
      start: recording,
    });
    await session.start();
    return {
      async stop() {
        try {
          const started = performance.now();
          const outcome = await session.stop();
          const ms = Math.round(performance.now() - started);
          const source =
            recorded === undefined
              ? undefined
              : new File([recorded], outcome.fileName, { type: recorded.type });
          return { mode: kind, ...(await verifyRow(repository, outcome, source, ms)) };
        } finally {
          db.close();
        }
      },
      cancel() {
        session.cancel();
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Deletes the check's database. */
export async function clearMediaCheck(): Promise<void> {
  localStorage.removeItem(DIGESTS_KEY);
  areaLookup = undefined;
  await AtlasDatabase.delete(MEDIA_CHECK_DATABASE);
}

/**
 * After the app was closed and opened again: reads back every item saved by the check and compares
 * each original with the digest taken when it was saved, decodes its thumbnail, and runs the media
 * and derived-store checks. One row per item, then one summary row.
 */
export async function verifyAfterRelaunch(): Promise<ResultRow[]> {
  const { db, repository } = openRepository();
  try {
    const areas = await repository.list(PROJECT, 'area');
    if (areas.length === 0) {
      return [{ check: 'after relaunch', ok: false, error: 'Nothing saved' }];
    }
    const digests = rememberedDigests();
    const items = (
      await Promise.all(areas.map((area) => repository.media.inSlot(area.id, SLOT)))
    ).flat();
    const rows: ResultRow[] = [];
    for (const item of items) {
      const stored = await repository.media.blob(item.blobKey);
      const expected = digests[item.id];
      const sameAsSaved =
        stored !== undefined && expected !== undefined && (await digest(stored)) === expected;
      rows.push({
        check: 'after relaunch',
        file: item.fileName,
        type: item.mime,
        storedBytes: stored?.size ?? 0,
        bytes: item.bytes,
        sameAsSaved,
        ok: sameAsSaved && stored.size === item.bytes,
        thumbnail: await thumbnailSize(
          item.thumbKey === undefined ? undefined : await repository.media.blob(item.thumbKey),
        ),
      });
    }
    const problems = await repository.media.check(PROJECT);
    const differences = await repository.checkDerived(PROJECT);
    rows.push({
      check: 'after relaunch: summary',
      areas: areas.length,
      items: items.length,
      itemsOk: rows.filter((row) => row.ok === true).length,
      mediaProblems: problems.map((p) => p.problem).join(', ') || 'none',
      derivedDifferences: differences.length,
      persisted: (await navigator.storage.persisted().catch(() => false)) ? 'yes' : 'no',
      ok:
        items.length > 0 &&
        rows.every((row) => row.ok === true) &&
        problems.length === 0 &&
        differences.length === 0,
    });
    return rows;
  } finally {
    db.close();
  }
}
