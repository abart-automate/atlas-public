/**
 * A small project for export and import tests: a project record, a device, three live media
 * items (photo, small JPEG, clip) with thumbnails, one tombstoned item, and their blobs.
 *
 * @packageDocumentation
 */
import { CLASSES, type MediaItem, type RecordEnvelope } from '../../domain/index.ts';
import type { ExportSnapshot } from '../../persistence/export-snapshot.ts';

export const SAMPLE_AT = '2026-12-12T10:00:00.000Z';

/** A record of the sample project. */
export function sampleRecord(
  id: string,
  classId: string,
  data: Record<string, unknown>,
  overrides: Partial<RecordEnvelope> = {},
): RecordEnvelope {
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data,
    userData: {},
    createdAt: SAMPLE_AT,
    createdBy: 'Ann',
    updatedAt: SAMPLE_AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

/** A media item of the sample device. */
export function sampleItem(id: string, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    projectId: 'p1',
    recordId: 'd1',
    slotPath: 'deviceFront',
    kind: 'image',
    mime: 'image/heic',
    fileName: `IMG_${id}.HEIC`,
    bytes: 4000,
    width: 3024,
    height: 4032,
    orientation: 6,
    capturedAt: SAMPLE_AT,
    capturedBy: 'Ann',
    caption: '',
    blobKey: `blob-${id}`,
    thumbKey: `thumb-${id}`,
    createdAt: SAMPLE_AT,
    updatedAt: SAMPLE_AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

export const SAMPLE_MEDIA: readonly MediaItem[] = [
  sampleItem('big'),
  sampleItem('small', { width: 1000, height: 800, mime: 'image/jpeg', fileName: 'IMG_small.jpg' }),
  sampleItem('clip', { kind: 'video', mime: 'video/mp4', fileName: 'VID.mp4', bytes: 9000 }),
  sampleItem('gone', { deleted: true }),
];

/** The sample snapshot; `cap` sets the project's resolution cap. */
export function sampleSnapshot(cap?: number): ExportSnapshot {
  const project = sampleRecord('p1', 'project', {
    name: 'Plant',
    ...(cap === undefined ? {} : { resolutionCap: { value: cap } }),
  });
  return {
    project,
    records: [project, sampleRecord('d1', 'device', { name: 'VFD' })],
    media: SAMPLE_MEDIA,
    userAttributes: { device: [{ id: 'torque', label: 'Torque', type: 'text' }] },
    classVersions: Object.fromEntries(CLASSES.all.map((c) => [c.id, c.version])),
    unreadable: [],
  };
}

/** Bytes of each blob: originals of `bytes` size filled with 1, thumbnails of 50 bytes. */
export const SAMPLE_BLOBS: ReadonlyMap<string, Blob> = new Map(
  SAMPLE_MEDIA.flatMap((item) => [
    [item.blobKey, new Blob([new Uint8Array(item.bytes).fill(1)])],
    [item.thumbKey ?? '', new Blob([new Uint8Array(50).fill(2)])],
  ]),
);

export const sampleReadBlob = (key: string): Promise<Blob | undefined> =>
  Promise.resolve(SAMPLE_BLOBS.get(key));

export const SAMPLE_DETAILS = {
  exportId: 'e1',
  appVersion: '0.0.0',
  exportedAt: '2026-12-12T14:05:00.000Z',
  exportedBy: 'Ann',
  deviceId: 'device-0',
};
