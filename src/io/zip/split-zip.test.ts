import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { MediaItem } from '../../domain/index.ts';
import { parsePartIndex, type PartIndex } from '../format/export-format.ts';
import { crc32, Crc32 } from './crc32.ts';
import {
  exportFiles,
  originalPath,
  thumbnailPath,
  writeSplitZip,
  type ExportFile,
  type PartSink,
  type ZipPart,
} from './split-zip.ts';

const encoder = new TextEncoder();

/** `size` bytes that differ per `seed`. */
function bytes(size: number, seed: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, index) => (index * 31 + seed) % 251);
}

function file(path: string, size: number, seed = 1): ExportFile {
  return { path, blob: new Blob([bytes(size, seed) as BlobPart]) };
}

async function entries(part: ZipPart): Promise<Record<string, Uint8Array>> {
  return unzipSync(new Uint8Array(await part.blob.arrayBuffer()));
}

async function indexOf(part: ZipPart): Promise<PartIndex> {
  const raw = (await entries(part))['part.json'];
  if (raw === undefined) throw new Error('no part.json');
  const parsed = parsePartIndex(JSON.parse(strFromU8(raw)));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.value;
}

const MANIFEST = '{"manifest":true}';
const DATA = JSON.stringify({ records: ['x'.repeat(5000)] });

const base = {
  exportId: 'e1',
  texts: () => Promise.resolve({ manifestText: MANIFEST, dataText: DATA }),
  mtime: new Date(2026, 11, 12, 14, 5),
};

describe('crc32', () => {
  it('matches the standard check value, in one piece or many', () => {
    const text = encoder.encode('123456789');
    expect(crc32(text)).toBe(0xcb_f4_39_26);
    const running = new Crc32();
    running.update(text.subarray(0, 4));
    running.update(text.subarray(4));
    expect(running.value()).toBe(0xcb_f4_39_26);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('writeSplitZip', () => {
  it('writes one part with the files, then the manifest, data and an index', async () => {
    const files = [file('media/a.jpg', 300, 1), file('thumbs/a.jpg', 40, 2)];
    const parts = await writeSplitZip({ ...base, files });
    expect(parts).toHaveLength(1);
    const [part] = parts as [ZipPart];
    expect(part).toMatchObject({ number: 1, last: true });
    expect(part.files).toEqual(['media/a.jpg', 'thumbs/a.jpg', 'manifest.json', 'data.json']);
    const content = await entries(part);
    expect(strFromU8(content['manifest.json'] as Uint8Array)).toBe(MANIFEST);
    expect(strFromU8(content['data.json'] as Uint8Array)).toBe(DATA);
    expect(content['media/a.jpg']).toEqual(bytes(300, 1));
    const index = await indexOf(part);
    expect(index).toMatchObject({ exportId: 'e1', part: 1, last: true });
    for (const listed of index.files) {
      const stored = content[listed.path] as Uint8Array;
      expect(listed).toEqual({ path: listed.path, bytes: stored.length, crc32: crc32(stored) });
    }
  });

  it('splits by whole files, gives an oversized file its own part, and reports progress', async () => {
    const files = [
      file('media/1.jpg', 400, 1),
      file('media/2.jpg', 400, 2),
      file('media/big.mp4', 2500, 3),
      file('media/3.jpg', 100, 4),
    ];
    const progress: number[] = [];
    const parts = await writeSplitZip({
      ...base,
      files,
      partBytes: 1000,
      onProgress: ({ files: done }) => progress.push(done),
    });
    expect(parts.map((part) => part.files)).toEqual([
      ['media/1.jpg', 'media/2.jpg'],
      ['media/big.mp4'],
      ['media/3.jpg', 'manifest.json', 'data.json'],
    ]);
    expect(parts.map((part) => part.last)).toEqual([false, false, true]);
    expect((await indexOf(parts[2] as ZipPart)).part).toBe(3);
    expect(progress).toEqual([1, 2, 3, 4]);
    const big = await entries(parts[1] as ZipPart);
    expect(big['media/big.mp4']).toEqual(bytes(2500, 3));
    expect(Object.keys(big)).toEqual(['media/big.mp4', 'part.json']);
  });

  it('prepares each file once, just before writing, and splits by the prepared size', async () => {
    const prepared: string[] = [];
    const shrink = (path: string) => (blob: Blob) => {
      prepared.push(path);
      return Promise.resolve(blob.slice(0, 300));
    };
    const files = [
      { ...file('media/1.jpg', 900), prepare: shrink('1') },
      { ...file('media/2.jpg', 900), prepare: shrink('2') },
      { ...file('media/3.jpg', 900), prepare: shrink('3') },
      file('media/4.jpg', 900),
    ];
    const parts = await writeSplitZip({ ...base, files, partBytes: 1000 });
    expect(prepared).toEqual(['1', '2', '3']);
    expect(parts.map((part) => part.files)).toEqual([
      ['media/1.jpg', 'media/2.jpg', 'media/3.jpg'],
      ['media/4.jpg', 'manifest.json', 'data.json'],
    ]);
    expect((await entries(parts[0] as ZipPart))['media/3.jpg']).toEqual(bytes(300, 1));
  });

  it('writes the manifest and data only after every file', async () => {
    const order: string[] = [];
    const files = [
      {
        ...file('media/1.jpg', 10),
        prepare: (blob: Blob) => {
          order.push('file');
          return Promise.resolve(blob);
        },
      },
    ];
    const texts = () => {
      order.push('texts');
      return base.texts();
    };
    await writeSplitZip({ ...base, texts, files });
    expect(order).toEqual(['file', 'texts']);
  });

  it('writes only the manifest and data when there are no files', async () => {
    const parts = await writeSplitZip({ ...base, files: [] });
    expect(parts.map((part) => [part.last, part.files])).toEqual([
      [true, ['manifest.json', 'data.json']],
    ]);
  });

  it('uses the sink it is given for each part, and refuses repeated paths', async () => {
    const opened: number[] = [];
    let drains = 0;
    const sink = (number: number): PartSink => {
      opened.push(number);
      const chunks: Uint8Array[] = [];
      return {
        push: (chunk) => chunks.push(chunk),
        drain: () => {
          drains += 1;
          return Promise.resolve();
        },
        finish: () => Promise.resolve(new Blob(chunks as BlobPart[])),
      };
    };
    const files = [file('media/1.jpg', 600), file('media/2.jpg', 600)];
    await writeSplitZip({ ...base, files, partBytes: 1000, openPart: sink });
    expect(opened).toEqual([1, 2]);
    expect(drains).toBeGreaterThan(4);
    await expect(
      writeSplitZip({ ...base, files: [file('media/1.jpg', 5), file('media/1.jpg', 5)] }),
    ).rejects.toThrow('Repeated or reserved path in export: media/1.jpg');
    await expect(writeSplitZip({ ...base, files: [file('part.json', 5)] })).rejects.toThrow();
  });
});

describe('exportFiles', () => {
  const item = (id: string, overrides: Partial<MediaItem> = {}) =>
    ({
      id,
      blobKey: `blob-${id}`,
      thumbKey: `thumb-${id}`,
      fileName: `IMG_${id}.JPG`,
      deleted: false,
      ...overrides,
    }) as MediaItem;

  it('lists live originals and thumbnails once, and what is missing', async () => {
    const stored = new Map([
      ['blob-1', new Blob(['one'])],
      ['thumb-1', new Blob(['t'])],
      ['blob-3', new Blob(['three'])],
    ]);
    const media = [
      item('1'),
      item('2', { deleted: true }),
      item('3', { thumbKey: 'thumb-1' }),
      item('4', { fileName: 'clip' }),
    ];
    const { files, missing } = await exportFiles(media, (key) => Promise.resolve(stored.get(key)));
    expect(files.map((entry) => entry.path)).toEqual([
      'media/blob-1.jpg',
      'thumbs/thumb-1.jpg',
      'media/blob-3.jpg',
    ]);
    expect(missing).toEqual([
      { mediaId: '4', key: 'blob-4' },
      { mediaId: '4', key: 'thumb-4' },
    ]);
  });

  it('names paths from keys and the original extension', () => {
    expect(originalPath({ blobKey: 'k', fileName: 'VID_1.MOV' })).toBe('media/k.mov');
    expect(originalPath({ blobKey: 'k', fileName: 'notes.backup-file' })).toBe('media/k');
    expect(thumbnailPath('t')).toBe('thumbs/t.jpg');
  });
});
