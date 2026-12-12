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
import {
  AudioRecording,
  startBrowserRecorder,
  type StartRecorder,
} from '../media/audio-recording.ts';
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

/** The check's Area record, made on first use. */
async function checkArea(repository: RecordRepository): Promise<string> {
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
  const sameBytes =
    stored !== undefined &&
    source !== undefined &&
    (await digest(stored)) === (await digest(source));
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

/** One voice recording into the check's Area: start, then stop (saved and checked) or cancel. */
export interface AudioCheck {
  /** Stops, saves and checks the recording against the recorder's bytes; closes the database. */
  stop(): Promise<ResultRow>;
  /** Throws the recording away and closes the database. */
  cancel(): void;
}

/** Opens the microphone and starts a recording into the check's Area. */
export async function startAudioCheck(
  start: StartRecorder = startBrowserRecorder,
): Promise<AudioCheck> {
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
    const session = await AudioRecording.open(repository, await checkArea(repository), SLOT, {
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
          return { mode: 'audio', ...(await verifyRow(repository, outcome, source, ms)) };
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
  await AtlasDatabase.delete(MEDIA_CHECK_DATABASE);
}
