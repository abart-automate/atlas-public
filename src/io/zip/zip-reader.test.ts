import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { crc32 } from './crc32.ts';
import { writeSplitZip } from './split-zip.ts';
import { blobCrc32, entryBlob, entryText, zipEntries, ZipReadError } from './zip-reader.ts';

const media = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7) % 256);

async function exported(): Promise<Blob> {
  const [part] = await writeSplitZip({
    exportId: 'e1',
    files: [{ path: 'media/k.jpg', blob: new Blob([media]) }],
    texts: () => Promise.resolve({ manifestText: '{"a":1}', dataText: '{"records":[]}' }),
    mtime: new Date(2026, 0, 1),
  });
  if (part === undefined) throw new Error('no part');
  return part.blob;
}

describe('zip reader', () => {
  it('checks a file larger than one read piece by piece, and an empty one', async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024 + 7).map((_, index) => (index * 31) % 251);
    expect(await blobCrc32(new Blob([bytes]))).toBe(crc32(bytes));
    expect(await blobCrc32(new Blob([]))).toBe(crc32(new Uint8Array(0)));
  });

  it('lists and reads what the export writes, stored entries as slices', async () => {
    const zip = await exported();
    const entries = await zipEntries(zip);
    expect(entries.map((entry) => [entry.path, entry.method])).toEqual([
      ['media/k.jpg', 0],
      ['manifest.json', 8],
      ['data.json', 8],
      ['part.json', 8],
    ]);
    const [file, manifest] = entries;
    if (file === undefined || manifest === undefined) throw new Error('missing');
    expect(file).toMatchObject({ size: 3000, compressedSize: 3000, crc32: crc32(media) });
    const content = await entryBlob(zip, file);
    expect(new Uint8Array(await content.arrayBuffer())).toEqual(media);
    expect(await blobCrc32(content)).toBe(file.crc32);
    expect(await entryText(zip, manifest)).toBe('{"a":1}');
  });

  it('reads a ZIP made elsewhere, with a comment and a UTF-8 name', async () => {
    const zip = new Blob([
      zipSync(
        { 'notes/ünï.txt': [strToU8('hello'), { level: 9 }], 'raw.bin': [media, { level: 0 }] },
        { comment: 'made by hand' },
      ),
    ]);
    const entries = await zipEntries(zip);
    expect(entries.map((entry) => entry.path)).toEqual(['notes/ünï.txt', 'raw.bin']);
    expect(await entryText(zip, entries[0] as (typeof entries)[0])).toBe('hello');
  });

  it('refuses what is not a ZIP, or is cut short or damaged', async () => {
    await expect(zipEntries(new Blob(['just text']))).rejects.toThrow('Not a ZIP file');
    const zip = new Uint8Array(await (await exported()).arrayBuffer());
    await expect(zipEntries(new Blob([zip.slice(0, 200)]))).rejects.toThrow(ZipReadError);
    const directoryCut = new Blob([zip.slice(0, zip.length - 60), zip.slice(zip.length - 22)]);
    await expect(zipEntries(directoryCut)).rejects.toThrow('Damaged ZIP file');
    const entries = await zipEntries(new Blob([zip]));
    const manifest = entries[1] as (typeof entries)[0];
    const garbled = zip.slice();
    garbled.fill(0, manifest.localOffset, manifest.localOffset + 4);
    await expect(entryBlob(new Blob([garbled]), manifest)).rejects.toThrow('entry manifest.json');
    const badData = zip.slice();
    badData.fill(0xff, manifest.localOffset + 30 + 13, manifest.localOffset + 30 + 13 + 6);
    await expect(entryBlob(new Blob([badData]), manifest)).rejects.toThrow('Damaged ZIP file');
    const short = { ...manifest, compressedSize: zip.length };
    await expect(entryBlob(new Blob([zip]), short)).rejects.toThrow('entry manifest.json');
  });

  it('refuses ZIP64, encryption and other compression', async () => {
    const zip = new Uint8Array(await (await exported()).arrayBuffer());
    const end = zip.length - 22;
    const view = (bytes: Uint8Array) => new DataView(bytes.buffer);
    const zip64 = zip.slice();
    view(zip64).setUint16(end + 10, 0xffff, true);
    await expect(zipEntries(new Blob([zip64]))).rejects.toThrow('ZIP64');
    const directoryStart = view(zip).getUint32(end + 16, true);
    const encrypted = zip.slice();
    view(encrypted).setUint16(directoryStart + 8, 1, true);
    await expect(zipEntries(new Blob([encrypted]))).rejects.toThrow('Encrypted entry');
    const lzma = zip.slice();
    view(lzma).setUint16(directoryStart + 10, 14, true);
    await expect(zipEntries(new Blob([lzma]))).rejects.toThrow('Unsupported compression');
  });
});
