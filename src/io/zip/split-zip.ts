/**
 * The split ZIP export (Phase 4 B1): streams the media files into ZIP parts with fflate, one
 * file at a time, so memory holds about one file's chunks plus what the part sink keeps
 * (DECISIONS › Large exports). A part closes when the next file would pass the part size; a file
 * is never split, so every part is a ZIP that opens on its own, and a file larger than the part
 * size gets a part of its own. The last part then takes `manifest.json` and `data.json`, written
 * only once every file is, so the data can describe the files as exported (a reduced photo's
 * size). Every part ends with `part.json` listing its files with their sizes and CRC-32.
 *
 * Where a part's bytes wait until it is sent (memory, or staged in IndexedDB) is the sink's
 * business, chosen from spike C6.
 *
 * @packageDocumentation
 */
import { Zip, ZipDeflate, ZipPassThrough, type ZipInputFile } from 'fflate';
import type { MediaItem } from '../../domain/index.ts';
import { DATA_FILE, MANIFEST_FILE, PART_FILE, type PartIndex } from '../format/export-format.ts';
import { Crc32 } from './crc32.ts';

/** Default part size until spike C6 gives its verdict: 500 MB. */
export const DEFAULT_PART_BYTES = 500 * 1024 * 1024;

/** A media original or thumbnail to put in the ZIP. */
export interface ExportFile {
  readonly path: string;
  readonly blob: Blob;
  /**
   * Turns the stored blob into what is written (a reduced photo), just before writing it, so only
   * one prepared file is in memory at a time. Its size counts toward the part.
   */
  readonly prepare?: (blob: Blob) => Promise<Blob>;
}

/** A media file the export should hold but whose blob is not stored. */
export interface MissingFile {
  readonly mediaId: string;
  readonly key: string;
}

/** Where one part's ZIP bytes go while it is written. */
export interface PartSink {
  push(chunk: Uint8Array): void;
  /** Resolves once what was pushed is stored, so memory stays bounded. */
  drain(): Promise<void>;
  /** The finished part. */
  finish(): Promise<Blob>;
}

/** A finished ZIP part. */
export interface ZipPart {
  /** 1 for the first part. */
  readonly number: number;
  readonly last: boolean;
  readonly blob: Blob;
  /** The part's files other than `part.json`, in the order written. */
  readonly files: readonly string[];
}

/** What to write. */
export interface SplitZipInput {
  readonly exportId: string;
  /** The manifest and data, made once every file is written (for the last part). */
  readonly texts: () => Promise<{ readonly manifestText: string; readonly dataText: string }>;
  readonly files: readonly ExportFile[];
  /** Largest part, counted as the media files' sizes (the last part adds the JSON files). */
  readonly partBytes?: number;
  /** Modification time stamped on every entry (the export's time). */
  readonly mtime: Date;
  /** A sink for part `number`; in memory by default. */
  readonly openPart?: (number: number) => PartSink;
  /** Called after each file with the files and bytes written so far. */
  readonly onProgress?: (progress: { files: number; bytes: number; part: number }) => void;
}

/** The extension of `fileName` (`.jpg`), when it has a short, plain one. */
function extensionOf(fileName: string): string {
  const match = /\.[A-Za-z0-9]{1,5}$/.exec(fileName);
  return match === null ? '' : match[0].toLowerCase();
}

/** The ZIP path of a media original: `media/<blobKey>.<ext>`. */
export function originalPath(item: Pick<MediaItem, 'blobKey' | 'fileName'>): string {
  return `media/${item.blobKey}${extensionOf(item.fileName)}`;
}

/** The ZIP path of a thumbnail: `thumbs/<thumbKey>.jpg`. */
export function thumbnailPath(thumbKey: string): string {
  return `thumbs/${thumbKey}.jpg`;
}

/**
 * The files a ZIP export of `media` holds: each live item's original and thumbnail, once per
 * blob key. Tombstoned items travel as rows only. Blobs are looked up (not read) here, so the
 * manifest can count them before anything is written.
 */
export async function exportFiles(
  media: readonly MediaItem[],
  readBlob: (key: string) => Promise<Blob | undefined>,
): Promise<{ files: ExportFile[]; missing: MissingFile[] }> {
  const files: ExportFile[] = [];
  const missing: MissingFile[] = [];
  const seen = new Set<string>();
  const add = async (mediaId: string, key: string, path: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const blob = await readBlob(key);
    if (blob === undefined) missing.push({ mediaId, key });
    else files.push({ path, blob });
  };
  for (const item of media) {
    if (item.deleted) continue;
    await add(item.id, item.blobKey, originalPath(item));
    if (item.thumbKey !== undefined)
      await add(item.id, item.thumbKey, thumbnailPath(item.thumbKey));
  }
  return { files, missing };
}

/** A sink that keeps a part's chunks in memory. */
export function memoryPartSink(): PartSink {
  const chunks: Uint8Array[] = [];
  return {
    push: (chunk) => chunks.push(chunk),
    drain: () => Promise.resolve(),
    finish: () =>
      Promise.resolve(new Blob(chunks as Uint8Array<ArrayBuffer>[], { type: 'application/zip' })),
  };
}

/** Feeds `entry` the bytes of `source`, computing their CRC-32 on the way. */
async function writeEntry(
  zip: Zip,
  entry: ZipInputFile & { push(chunk: Uint8Array, final?: boolean): void },
  source: Blob | Uint8Array,
  sink: PartSink,
): Promise<{ bytes: number; crc32: number }> {
  zip.add(entry);
  const crc = new Crc32();
  let bytes = 0;
  if (source instanceof Uint8Array) {
    crc.update(source);
    bytes = source.length;
    entry.push(source, true);
  } else {
    const reader = source.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      crc.update(value);
      bytes += value.length;
      entry.push(value);
      await sink.drain();
    }
    entry.push(new Uint8Array(0), true);
  }
  await sink.drain();
  return { bytes, crc32: crc.value() };
}

/** Writes the export as ZIP parts and returns them in order. */
export async function writeSplitZip(input: SplitZipInput): Promise<ZipPart[]> {
  const paths = new Set<string>([MANIFEST_FILE, DATA_FILE, PART_FILE]);
  for (const file of input.files) {
    // fflate would write both copies; an importer could then read either.
    if (paths.has(file.path)) throw new Error(`Repeated or reserved path in export: ${file.path}`);
    paths.add(file.path);
  }
  const partBytes = input.partBytes ?? DEFAULT_PART_BYTES;
  const openPart = input.openPart ?? memoryPartSink;
  const encoder = new TextEncoder();
  const parts: ZipPart[] = [];
  let next = 0;
  let written = { files: 0, bytes: 0 };
  // A file prepared for a part it did not fit in, carried over to the next part.
  let carried: Blob | undefined;
  for (;;) {
    const number = parts.length + 1;
    const sink = openPart(number);
    const failure: { error?: Error } = {};
    const zip = new Zip((error, chunk) => {
      if (error) failure.error = error;
      else sink.push(chunk);
    });
    const listed: PartIndex['files'][number][] = [];
    const deflated = async (name: string, text: string) => {
      const entry = new ZipDeflate(name, { level: 6 });
      entry.mtime = input.mtime;
      return writeEntry(zip, entry, encoder.encode(text), sink);
    };
    let size = 0;
    while (next < input.files.length) {
      const file = input.files[next] as ExportFile; // next < length
      const blob =
        carried ?? (file.prepare === undefined ? file.blob : await file.prepare(file.blob));
      carried = undefined;
      if (listed.length > 0 && size + blob.size > partBytes) {
        carried = blob;
        break;
      }
      const entry = new ZipPassThrough(file.path);
      entry.mtime = input.mtime;
      const result = await writeEntry(zip, entry, blob, sink);
      listed.push({ path: file.path, ...result });
      size += result.bytes;
      next += 1;
      written = { files: written.files + 1, bytes: written.bytes + result.bytes };
      input.onProgress?.({ ...written, part: number });
    }
    const last = next >= input.files.length;
    if (last) {
      const { manifestText, dataText } = await input.texts();
      listed.push({ path: MANIFEST_FILE, ...(await deflated(MANIFEST_FILE, manifestText)) });
      listed.push({ path: DATA_FILE, ...(await deflated(DATA_FILE, dataText)) });
    }
    const index: PartIndex = { exportId: input.exportId, part: number, last, files: listed };
    await deflated(PART_FILE, JSON.stringify(index));
    zip.end();
    if (failure.error !== undefined) throw failure.error;
    parts.push({ number, last, blob: await sink.finish(), files: listed.map((file) => file.path) });
    if (last) break;
  }
  return parts;
}
