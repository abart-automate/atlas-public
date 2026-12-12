import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { CLASSES, type MediaItem, type RecordEnvelope } from '../domain/index.ts';
import type { ExportSnapshot } from '../persistence/export-snapshot.ts';
import { parseExportData, parseManifest, type ExportData } from './format/export-format.ts';
import { sha256Hex } from './json-export.ts';
import { zipExport, type PhotoReducer, type ZipExport } from './zip-export.ts';

const AT = '2026-12-12T10:00:00.000Z';

function project(cap?: number): RecordEnvelope {
  return {
    id: 'p1',
    projectId: 'p1',
    classId: 'project',
    schemaVersion: 1,
    data: { name: 'Plant', ...(cap === undefined ? {} : { resolutionCap: { value: cap } }) },
    userData: {},
    createdAt: AT,
    createdBy: 'Ann',
    updatedAt: AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
  };
}

function item(id: string, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    projectId: 'p1',
    recordId: 'p1',
    slotPath: 'photos',
    kind: 'image',
    mime: 'image/heic',
    fileName: `IMG_${id}.HEIC`,
    bytes: 4000,
    width: 3024,
    height: 4032,
    orientation: 6,
    capturedAt: AT,
    capturedBy: 'Ann',
    caption: '',
    blobKey: `blob-${id}`,
    thumbKey: `thumb-${id}`,
    createdAt: AT,
    updatedAt: AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

const media = [
  item('big'),
  item('small', { width: 1000, height: 800, mime: 'image/jpeg', fileName: 'IMG_small.jpg' }),
  item('clip', { kind: 'video', mime: 'video/mp4', fileName: 'VID.mp4', bytes: 9000 }),
  item('gone', { deleted: true }),
];

function snapshot(cap?: number): ExportSnapshot {
  return {
    project: project(cap),
    records: [project(cap)],
    media,
    userAttributes: {},
    classVersions: Object.fromEntries(CLASSES.all.map((c) => [c.id, c.version])),
    unreadable: [],
  };
}

const blobs = new Map<string, Blob>(
  media.flatMap((m) => [
    [m.blobKey, new Blob([new Uint8Array(m.bytes).fill(1)])],
    [m.thumbKey ?? '', new Blob([new Uint8Array(50).fill(2)])],
  ]),
);
const readBlob = (key: string) => Promise.resolve(blobs.get(key));

const details = {
  exportId: 'e1',
  appVersion: '0.0.0',
  exportedAt: '2026-12-12T14:05:00.000Z',
  exportedBy: 'Ann',
  deviceId: 'device-0',
};

/** Shrinks to `edge`, as the canvas would; records each edge asked for. */
function fakeReducer(asked: number[]): PhotoReducer {
  return (blob, edge) => {
    asked.push(edge);
    return Promise.resolve({ blob: blob.slice(0, 700), width: edge * 0.75, height: edge });
  };
}

async function contents(result: ZipExport): Promise<Record<string, Uint8Array>> {
  const all: Record<string, Uint8Array> = {};
  for (const part of result.parts) {
    Object.assign(all, unzipSync(new Uint8Array(await part.blob.arrayBuffer())));
  }
  return all;
}

async function dataOf(result: ZipExport): Promise<ExportData> {
  const files = await contents(result);
  const manifest = parseManifest(JSON.parse(strFromU8(files['manifest.json'] as Uint8Array)));
  if (!manifest.ok) throw new Error(JSON.stringify(manifest.problems));
  const text = strFromU8(files['data.json'] as Uint8Array);
  expect(await sha256Hex(text)).toBe(manifest.value.dataSha256);
  const data = parseExportData(JSON.parse(text), manifest.value);
  if (!data.ok) throw new Error(JSON.stringify(data.problems));
  return data.value;
}

describe('zipExport', () => {
  it('exports originals and thumbnails of live items, byte for byte', async () => {
    const result = await zipExport({ snapshot: snapshot(), details, readBlob });
    expect(result.manifest).toMatchObject({
      media: 'originals',
      counts: { records: 1, mediaItems: 4, mediaFiles: 6 },
    });
    expect(result.parts.map((part) => part.fileName)).toEqual([
      'Plant-20261212-' + hhmm() + '.atlas.zip',
    ]);
    const files = await contents(result);
    expect(files['media/blob-big.heic']).toEqual(new Uint8Array(4000).fill(1));
    expect(files['media/blob-gone.heic']).toBeUndefined();
    expect((await dataOf(result)).media).toEqual(media);
    expect(result.missing).toEqual([]);
  });

  it('reduces only photos that may exceed the edge, and describes them as exported', async () => {
    const asked: number[] = [];
    const result = await zipExport({
      snapshot: snapshot(),
      details,
      readBlob,
      reduced: true,
      reduce: fakeReducer(asked),
    });
    expect(asked).toEqual([2048]);
    expect(result.manifest.media).toBe('reduced');
    const files = await contents(result);
    expect(files['media/blob-big.heic']).toHaveLength(700);
    expect(files['thumbs/thumb-big.jpg']).toHaveLength(50);
    expect(files['media/blob-small.jpg']).toHaveLength(4000);
    const [big, small] = (await dataOf(result)).media;
    expect(big).toEqual({
      ...item('big'),
      mime: 'image/jpeg',
      fileName: 'IMG_big.jpg',
      bytes: 700,
      width: 1536,
      height: 2048,
      orientation: undefined,
    });
    expect(big && 'orientation' in big).toBe(false);
    expect(small).toEqual(media[1]);
  });

  it('applies the project cap without Reduced size, and keeps a photo the encoder leaves', async () => {
    const asked: number[] = [];
    const capped = await zipExport({
      snapshot: snapshot(1200),
      details,
      readBlob,
      reduce: fakeReducer(asked),
    });
    expect(asked).toEqual([1200]);
    expect(capped.manifest.media).toBe('reduced');
    const kept = await zipExport({
      snapshot: snapshot(),
      details,
      readBlob,
      reduced: true,
      reduce: () => Promise.resolve(undefined),
    });
    expect((await dataOf(kept)).media).toEqual(media);
  });

  it('exports originals when no encoder is given, and names several parts', async () => {
    const result = await zipExport({
      snapshot: snapshot(1200),
      details,
      readBlob,
      reduced: true,
      partBytes: 5000,
      onProgress: () => undefined,
    });
    expect(result.manifest.media).toBe('originals');
    // 4,000 + 50 | 4,000 + 50 | 9,000 (its own part) | 50
    expect(result.parts.map((part) => part.fileName)).toEqual(
      [1, 2, 3, 4].map((n) => `Plant-20261212-${hhmm()}-part-0${String(n)}-of-04.atlas.zip`),
    );
  });

  it('reports blobs that are not stored, and still exports their items', async () => {
    const result = await zipExport({
      snapshot: snapshot(),
      details,
      readBlob: (key) => (key === 'blob-clip' ? Promise.resolve(undefined) : readBlob(key)),
    });
    expect(result.missing).toEqual([{ mediaId: 'clip', key: 'blob-clip' }]);
    expect(result.manifest.counts.mediaFiles).toBe(5);
    expect((await dataOf(result)).media).toHaveLength(4);
  });
});

/** The export time's hour and minute in local time. */
function hhmm(): string {
  const at = new Date(details.exportedAt);
  return `${String(at.getHours()).padStart(2, '0')}${String(at.getMinutes()).padStart(2, '0')}`;
}
