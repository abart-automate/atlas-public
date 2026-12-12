/**
 * A project at the size the app is built for (ROADMAP Phase 3 exit): devices with photos, written
 * straight to the stores and then given their derived stores. Used by the scale test (E1, on
 * fake-indexeddb) and by the hidden media device check (E2, on a phone's IndexedDB), so both
 * measure the same data.
 *
 * Originals are not written (lists never read them); thumbnails are, when a maker is given,
 * because a list shows them.
 *
 * @packageDocumentation
 */
import { CLASSES, type RecordEnvelope } from '../domain/index.ts';
import type { AtlasDatabase, MediaRow } from './database.ts';
import type { RecordRepository } from './record-repository.ts';

/** The shape and stamps of a scale project. */
export interface ScaleProjectOptions {
  readonly projectId: string;
  readonly devices: number;
  readonly photosPerDevice: number;
  /** Creation and update time of every row. */
  readonly at: string;
  /** User name and device ID on every row. */
  readonly by: string;
}

/** The slot photo `n` (from 0) of a device goes in: front, part number, then other media. */
function slotFor(n: number): string {
  if (n === 0) return 'deviceFront';
  if (n === 1) return 'partNumberPhoto';
  return 'otherMedia';
}

/** Device `index` (from 1): ID `d-0001`, name `VFD-1`. */
export function scaleDeviceId(index: number): string {
  return `d-${String(index).padStart(4, '0')}`;
}

/** One device and its photos' media rows. */
function scaleDevice(
  index: number,
  options: ScaleProjectOptions,
): { record: RecordEnvelope; media: MediaRow[] } {
  const { projectId, photosPerDevice, at, by } = options;
  const recordId = scaleDeviceId(index);
  const media = Array.from({ length: photosPerDevice }, (_, n): MediaRow => {
    const id = `${recordId}-m${String(n)}`;
    return {
      id,
      projectId,
      recordId,
      slotPath: slotFor(n),
      kind: 'image',
      mime: 'image/jpeg',
      fileName: `IMG_${String(n)}.JPG`,
      bytes: 3_000_000,
      width: 4032,
      height: 3024,
      capturedAt: at,
      capturedBy: by,
      caption: '',
      blobKey: `${id}-blob`,
      thumbKey: `${id}-thumb`,
      createdAt: at,
      updatedAt: at,
      updatedBy: by,
      deviceId: by,
      stamps: {},
      deleted: false,
    };
  });
  const ids = media.map((item) => item.id);
  const record: RecordEnvelope = {
    id: recordId,
    projectId,
    classId: 'device',
    schemaVersion: CLASSES.get('device')?.version ?? 1,
    data: {
      name: `VFD-${String(index)}`,
      deviceFront: ids.slice(0, 1),
      partNumberPhoto: ids.slice(1, 2),
      otherMedia: ids.slice(2),
    },
    userData: {},
    createdAt: at,
    createdBy: by,
    updatedAt: at,
    updatedBy: by,
    deviceId: by,
    stamps: {},
    deleted: false,
  };
  return { record, media };
}

/** Every device record and media row of a scale project, devices in index order. */
export function scaleProject(options: ScaleProjectOptions): {
  records: RecordEnvelope[];
  media: MediaRow[];
} {
  const records: RecordEnvelope[] = [];
  const media: MediaRow[] = [];
  for (let index = 1; index <= options.devices; index++) {
    const device = scaleDevice(index, options);
    records.push(device.record);
    media.push(...device.media);
  }
  return { records, media };
}

/** Options for {@link seedScaleProject}. */
export interface SeedOptions extends ScaleProjectOptions {
  /** Makes the thumbnail of media row number `n` (from 0); no thumbnails are written without it. */
  readonly thumbnail?: (n: number) => Blob;
  /** Devices written per transaction. */
  readonly batch?: number;
  /** Called after each batch with the devices written so far. */
  readonly onProgress?: (devices: number) => void;
}

/**
 * Writes a scale project into `db` in batches (records, media rows and thumbnails together), then
 * rebuilds its derived stores (summaries with thumbnail keys, links, roll-ups) through
 * `repository`.
 */
export async function seedScaleProject(
  db: AtlasDatabase,
  repository: RecordRepository,
  options: SeedOptions,
): Promise<void> {
  const { thumbnail, batch = 100, onProgress } = options;
  let n = 0;
  for (let first = 1; first <= options.devices; first += batch) {
    const last = Math.min(options.devices, first + batch - 1);
    const records: RecordEnvelope[] = [];
    const media: MediaRow[] = [];
    for (let index = first; index <= last; index++) {
      const device = scaleDevice(index, options);
      records.push(device.record);
      media.push(...device.media);
    }
    const blobs =
      thumbnail === undefined
        ? []
        : media.flatMap((item) =>
            item.thumbKey === undefined ? [] : [{ key: item.thumbKey, blob: thumbnail(n++) }],
          );
    await db.transaction('rw', db.records, db.media, db.blobs, async () => {
      await db.records.bulkPut(records);
      await db.media.bulkPut(media);
      if (blobs.length > 0) await db.blobs.bulkPut(blobs);
    });
    onProgress?.(last);
  }
  await repository.rebuildDerived(options.projectId);
}
