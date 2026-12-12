/**
 * The Phase 3 media device check (E2), scale part: seeds a project of 1,000 devices with 10,000
 * photos and their thumbnails into a database of its own on the phone, then serves a plain device
 * list in pages of 50 (natural order, keyset paging), each page with its thumbnails, as the
 * product lists will read it. The app's data is never touched.
 *
 * @packageDocumentation
 */
import { uuidv7 } from 'uuidv7';
import { CLASSES, MIGRATIONS } from '../../domain/index.ts';
import { AtlasDatabase, type SummaryRow } from '../../persistence/database.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { seedScaleProject } from '../../persistence/scale-project.ts';

/** The scale check's own database, deleted by {@link clearScale}. */
export const MEDIA_SCALE_DATABASE = 'controls-atlas-media-scale';

const PROJECT = 'media-scale';

/** The size the app is built for (ROADMAP Phase 3 exit). */
export const SCALE_DEVICES = 1_000;
export const SCALE_PHOTOS_PER_DEVICE = 10;

/** Rows per list page, as the product lists will read them. */
export const SCALE_PAGE = 50;

/** Distinct thumbnails drawn; each is stored many times over, as separate blobs. */
const DISTINCT_THUMBNAILS = 40;

function openRepository(): { db: AtlasDatabase; repository: RecordRepository } {
  const db = new AtlasDatabase(MEDIA_SCALE_DATABASE);
  const repository = new RecordRepository({
    db,
    session: {
      deviceId: 'media-scale',
      userName: 'Media scale',
      now: () => new Date().toISOString(),
      newId: uuidv7,
    },
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  return { db, repository };
}

/** A 320 × 240 JPEG thumbnail at quality 0.8, like the app's, labelled `n`. */
async function drawThumbnail(n: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('No 2D canvas');
  context.fillStyle = `hsl(${String((n * 47) % 360)} 55% 45%)`;
  context.fillRect(0, 0, 320, 240);
  context.fillStyle = '#fff';
  context.font = 'bold 96px sans-serif';
  context.fillText(String(n), 24, 150);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) reject(new Error('toBlob returned null'));
        else resolve(blob);
      },
      'image/jpeg',
      0.8,
    );
  });
}

/** How many devices the scale database holds (0 before seeding). */
export async function scaleSeeded(): Promise<number> {
  const { db } = openRepository();
  try {
    return await db.summaries.where({ projectId: PROJECT, classId: 'device' }).count();
  } finally {
    db.close();
  }
}

/**
 * Seeds the scale project (replacing any earlier one): 1,000 devices, 10,000 photo rows and
 * 10,000 thumbnails, then its derived stores. Returns the time taken and the bytes of thumbnails.
 */
export async function seedScale(
  onProgress: (devices: number) => void,
): Promise<{ ms: number; thumbnailMB: number }> {
  await AtlasDatabase.delete(MEDIA_SCALE_DATABASE);
  const thumbnails = await Promise.all(
    Array.from({ length: DISTINCT_THUMBNAILS }, (_, n) => drawThumbnail(n)),
  );
  const { db, repository } = openRepository();
  try {
    const started = performance.now();
    let bytes = 0;
    await seedScaleProject(db, repository, {
      projectId: PROJECT,
      devices: SCALE_DEVICES,
      photosPerDevice: SCALE_PHOTOS_PER_DEVICE,
      at: new Date().toISOString(),
      by: 'media-scale',
      thumbnail: (n) => {
        const blob = thumbnails[n % DISTINCT_THUMBNAILS] ?? new Blob();
        bytes += blob.size;
        return blob;
      },
      onProgress,
    });
    return {
      ms: Math.round(performance.now() - started),
      thumbnailMB: Math.round((bytes / 1024 / 1024) * 10) / 10,
    };
  } finally {
    db.close();
  }
}

/** One page of the device list: rows, their thumbnails as object URLs, and the time to read it. */
export interface ScalePage {
  readonly rows: readonly SummaryRow[];
  /** Object URL of each row's thumbnail, by row ID; freed by {@link ScaleList.close}. */
  readonly thumbnails: ReadonlyMap<string, string>;
  readonly ms: number;
}

/** The device list over the scale database, open until {@link ScaleList.close}. */
export interface ScaleList {
  /** The page after `after` (the first page without it). */
  page(after?: SummaryRow): Promise<ScalePage>;
  /** Frees every thumbnail URL and closes the database. */
  close(): void;
}

/** Opens the device list. */
export function openScaleList(): ScaleList {
  const { db, repository } = openRepository();
  const urls: string[] = [];
  return {
    async page(after) {
      const started = performance.now();
      const rows = await repository.summaryPage(PROJECT, 'device', {
        ...(after === undefined ? {} : { after }),
        limit: SCALE_PAGE,
      });
      const keys = rows.map((row) => row.thumbKey ?? '');
      const blobs = await db.blobs.bulkGet(keys);
      const thumbnails = new Map<string, string>();
      rows.forEach((row, index) => {
        const blob = blobs[index]?.blob;
        if (blob === undefined) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        thumbnails.set(row.id, url);
      });
      return { rows, thumbnails, ms: performance.now() - started };
    },
    close() {
      urls.splice(0).forEach((url) => {
        URL.revokeObjectURL(url);
      });
      db.close();
    },
  };
}

/** Deletes the scale database. */
export async function clearScale(): Promise<void> {
  await AtlasDatabase.delete(MEDIA_SCALE_DATABASE);
}
