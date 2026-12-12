import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  sampleReadBlob,
  sampleSnapshot,
  SAMPLE_BLOBS,
  SAMPLE_DETAILS,
} from './__fixtures__/sample-export.ts';
import { jsonExport } from './json-export.ts';
import { crc32 } from './zip/crc32.ts';
import { readImport, type ImportRead, type PickedFile, type ReadImport } from './read-import.ts';
import { zipExport } from './zip-export.ts';

async function zipParts(partBytes?: number): Promise<PickedFile[]> {
  const result = await zipExport({
    snapshot: sampleSnapshot(),
    details: SAMPLE_DETAILS,
    readBlob: sampleReadBlob,
    ...(partBytes === undefined ? {} : { partBytes }),
  });
  return result.parts.map((part) => ({ name: part.fileName, blob: part.blob }));
}

function valueOf(read: ImportRead): ReadImport {
  if (!read.ok) throw new Error(JSON.stringify(read.problems));
  return read.value;
}

function problemsOf(read: ImportRead): string[] {
  if (read.ok) throw new Error('expected problems');
  return read.problems.map((problem) =>
    problem.file === undefined ? problem.message : `${problem.file}: ${problem.message}`,
  );
}

async function bytesOf(blob: Blob | undefined): Promise<Uint8Array> {
  if (blob === undefined) throw new Error('no blob');
  return new Uint8Array(await blob.arrayBuffer());
}

/** `part` with bytes `from`–`to` set to `value`. */
async function damaged(part: PickedFile, at: number, value = 0x55): Promise<PickedFile> {
  const bytes = await bytesOf(part.blob);
  bytes[at] = value;
  return { name: part.name, blob: new Blob([bytes as BlobPart]) };
}

describe('readImport: JSON', () => {
  it('reads a JSON export', async () => {
    const file = await jsonExport(sampleSnapshot(), SAMPLE_DETAILS);
    const read = valueOf(await readImport([{ name: file.fileName, blob: new Blob([file.text]) }]));
    expect(read.kind).toBe('json');
    expect(read.data.records).toEqual(sampleSnapshot().records);
    expect(read.blobs.size).toBe(0);
  });

  it('refuses text that is not JSON, a changed data block, or two JSON files', async () => {
    const file = await jsonExport(sampleSnapshot(), SAMPLE_DETAILS);
    expect(problemsOf(await readImport([{ name: 'x.json', blob: new Blob(['{nope']) }]))).toEqual([
      'x.json: Not a Controls Atlas export (not JSON)',
    ]);
    const edited = file.text.replace('"VFD"', '"VFD 2"');
    expect(problemsOf(await readImport([{ name: 'x.json', blob: new Blob([edited]) }]))).toEqual([
      'x.json: Damaged: the data does not match its checksum',
    ]);
    const blob = new Blob([file.text]);
    expect(
      problemsOf(
        await readImport([
          { name: 'a.json', blob },
          { name: 'b.json', blob },
        ]),
      ),
    ).toEqual(['Pick one JSON export, or the ZIP parts of one export']);
    expect(problemsOf(await readImport([]))).toEqual(['No file picked']);
    const wrongShape = JSON.stringify({ manifest: {}, data: {} });
    expect(
      problemsOf(await readImport([{ name: 'x.json', blob: new Blob([wrongShape]) }]))[0],
    ).toBe('x.json: manifest: Not a Controls Atlas export');
  });
});

describe('readImport: ZIP', () => {
  it('reads parts picked in any order, with every blob byte for byte', async () => {
    const parts = await zipParts(5000);
    expect(parts.length).toBeGreaterThan(2);
    const progress: number[] = [];
    const read = valueOf(
      await readImport([...parts].reverse(), ({ bytes }) => progress.push(bytes)),
    );
    expect(read.kind).toBe('zip');
    expect(read.manifest.counts.mediaFiles).toBe(6);
    expect([...read.blobs.keys()].sort()).toEqual(
      [...SAMPLE_BLOBS.keys()].filter((key) => !key.endsWith('gone')).sort(),
    );
    for (const [key, blob] of read.blobs) {
      expect(await bytesOf(blob)).toEqual(await bytesOf(SAMPLE_BLOBS.get(key)));
    }
    expect(progress.at(-1)).toBeGreaterThan(17_000);
  });

  it('names missing, repeated and foreign parts', async () => {
    const parts = await zipParts(5000);
    const [first, second, ...rest] = parts as [PickedFile, PickedFile, ...PickedFile[]];
    expect(problemsOf(await readImport([first, ...rest]))).toEqual([
      `Part 2 of ${String(parts.length)} is missing`,
    ]);
    expect(problemsOf(await readImport([first, second]))).toEqual(['The last part is missing']);
    expect(problemsOf(await readImport([first, first, second, ...rest]))).toEqual([
      `Part 1 picked twice: ${first.name}, ${first.name}`,
    ]);
    const other = await zipExport({
      snapshot: sampleSnapshot(),
      details: { ...SAMPLE_DETAILS, exportId: 'e2' },
      readBlob: sampleReadBlob,
    });
    const foreign = { name: 'other.zip', blob: (other.parts[0] as { blob: Blob }).blob };
    expect(problemsOf(await readImport([...parts, foreign]))).toEqual([
      'other.zip: From a different export than the others',
    ]);
  });

  it('finds a damaged file by its checksum', async () => {
    const [only] = await zipParts();
    if (only === undefined) throw new Error('no part');
    // Byte 100 is inside the first media file's stored bytes.
    const broken = await damaged(only, 100);
    expect(problemsOf(await readImport([broken]))).toEqual([
      `${only.name}: Damaged file media/blob-big.heic`,
    ]);
  });

  it('refuses files that are not parts of an export', async () => {
    const parts = await zipParts();
    const notZip = { name: 'notes.txt', blob: new Blob(['hello']) };
    expect(problemsOf(await readImport([...parts, notZip]))).toEqual(['notes.txt: Not a ZIP part']);
    const plain = {
      name: 'plain.zip',
      blob: new Blob([zipSync({ 'a.txt': strToU8('a') })]),
    };
    expect(problemsOf(await readImport([plain]))).toEqual([
      'plain.zip: Not a part of a Controls Atlas export',
    ]);
    const badIndex = {
      name: 'bad.zip',
      blob: new Blob([zipSync({ 'part.json': strToU8('{"part":0}') })]),
    };
    expect(problemsOf(await readImport([badIndex]))).toEqual(['bad.zip: Damaged part index']);
    const cut = {
      name: 'cut.zip',
      blob: new Blob([zipSync({ 'a.txt': strToU8('a') }).slice(0, 20)]),
    };
    expect(problemsOf(await readImport([cut]))).toEqual(['cut.zip: Not a ZIP file']);
  });

  it('checks the files a part lists against what it holds', async () => {
    const index = (files: object[], last = true) =>
      strToU8(JSON.stringify({ exportId: 'e1', part: 1, last, files }));
    const extra = zipSync({
      'stray.txt': strToU8('x'),
      'part.json': index([{ path: 'gone.jpg', bytes: 1, crc32: 0 }]),
    });
    expect(
      problemsOf(await readImport([{ name: 'p.zip', blob: new Blob([extra as BlobPart]) }])),
    ).toEqual(['p.zip: Unexpected file stray.txt', 'p.zip: Missing file gone.jpg']);
    const noManifest = zipSync({ 'part.json': index([]) });
    expect(
      problemsOf(await readImport([{ name: 'p.zip', blob: new Blob([noManifest as BlobPart]) }])),
    ).toEqual(['p.zip: The manifest or data is missing from the last part']);
  });
});

describe('readImport: the last part’s manifest and data', () => {
  /** A one-part export made by hand, with a correct part index over `files`. */
  function handMade(files: Record<string, string>): PickedFile {
    const listed = Object.entries(files).map(([path, text]) => {
      const bytes = strToU8(text);
      return { path, bytes: bytes.length, crc32: crc32(bytes) };
    });
    const entries = Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, strToU8(text)]),
    );
    const index = { exportId: 'e1', part: 1, last: true, files: listed };
    const zip = zipSync({ ...entries, 'part.json': strToU8(JSON.stringify(index)) });
    return { name: 'hand.zip', blob: new Blob([zip]) };
  }

  /** The manifest and data of the sample export, to edit. */
  async function sample(): Promise<{ manifest: Record<string, unknown>; dataText: string }> {
    const file = await jsonExport(sampleSnapshot(), SAMPLE_DETAILS);
    const raw = JSON.parse(file.text) as { manifest: Record<string, unknown>; data: unknown };
    return {
      manifest: { ...raw.manifest, media: 'originals' },
      dataText: JSON.stringify(raw.data),
    };
  }

  it('refuses a manifest or data that is not JSON, or of another export', async () => {
    const { manifest, dataText } = await sample();
    const notJson = handMade({ 'manifest.json': '{', 'data.json': dataText });
    expect(problemsOf(await readImport([notJson]))).toEqual([
      'hand.zip: Damaged manifest or data (not JSON)',
    ]);
    const other = handMade({
      'manifest.json': JSON.stringify({ ...manifest, exportId: 'e9' }),
      'data.json': dataText,
    });
    expect(problemsOf(await readImport([other]))).toEqual([
      'hand.zip: The manifest is from a different export',
    ]);
    const badShape = handMade({
      'manifest.json': JSON.stringify({ ...manifest, counts: {} }),
      'data.json': dataText,
    });
    expect(problemsOf(await readImport([badShape]))[0]).toMatch(/^hand\.zip: counts\./);
  });

  it('refuses data that does not match its checksum or its manifest', async () => {
    const { manifest, dataText } = await sample();
    const edited = handMade({
      'manifest.json': JSON.stringify(manifest),
      'data.json': dataText.replace('"VFD"', '"VFD 2"'),
    });
    expect(problemsOf(await readImport([edited]))).toEqual([
      'hand.zip: Damaged: the data does not match its checksum',
    ]);
    const counted = { ...manifest, counts: { records: 9, mediaItems: 4, mediaFiles: 0 } };
    const mismatched = handMade({
      'manifest.json': JSON.stringify(counted),
      'data.json': dataText,
    });
    expect(problemsOf(await readImport([mismatched]))).toEqual([
      'hand.zip: data.records: Count differs from the manifest',
    ]);
  });

  it('refuses media files that belong to no item, and a wrong media file count', async () => {
    const { manifest, dataText } = await sample();
    const stray = handMade({
      'media/unknown.jpg': 'x',
      'manifest.json': JSON.stringify(manifest),
      'data.json': dataText,
    });
    expect(problemsOf(await readImport([stray]))).toEqual([
      'hand.zip: media/unknown.jpg belongs to no media item',
      'The manifest counts 0 media files, the parts hold 1',
    ]);
  });
});
