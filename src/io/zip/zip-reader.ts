/**
 * Reads ZIP files without loading them: the central directory is read from the end of the file,
 * and each entry from its offset, so a stored (uncompressed) media file comes back as a slice of
 * the picked file, which the browser keeps on disk. Deflated entries (the JSON files) are
 * inflated in memory; they are small. Covers what the export writes: stored and deflated entries,
 * no ZIP64, no encryption.
 *
 * @packageDocumentation
 */
import { inflateSync, strFromU8 } from 'fflate';
import { Crc32 } from './crc32.ts';

/** A ZIP file this reader cannot read, with why. */
export class ZipReadError extends Error {
  override name = 'ZipReadError';
}

/** One entry of a ZIP's central directory. */
export interface ZipEntry {
  readonly path: string;
  /** 0 stored, 8 deflated. */
  readonly method: 0 | 8;
  readonly compressedSize: number;
  readonly size: number;
  readonly crc32: number;
  /** Offset of the entry's local header. */
  readonly localOffset: number;
}

const END_SIGNATURE = 0x06_05_4b_50;
const CENTRAL_SIGNATURE = 0x02_01_4b_50;
const LOCAL_SIGNATURE = 0x04_03_4b_50;
const END_BYTES = 22;
/** The end record plus the longest comment a ZIP may carry. */
const END_SEARCH_BYTES = END_BYTES + 0xff_ff;

async function bytesAt(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** The entries of the ZIP `blob`, in central-directory order. */
export async function zipEntries(blob: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, blob.size - END_SEARCH_BYTES);
  const tail = await bytesAt(blob, tailStart, blob.size);
  let end = -1;
  for (let at = tail.byteLength - END_BYTES; at >= 0; at -= 1) {
    if (tail.getUint32(at, true) === END_SIGNATURE) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ZipReadError('Not a ZIP file');
  const count = tail.getUint16(end + 10, true);
  const directoryBytes = tail.getUint32(end + 12, true);
  const directoryStart = tail.getUint32(end + 16, true);
  if (count === 0xff_ff || directoryStart === 0xff_ff_ff_ff) {
    throw new ZipReadError('ZIP64 files are not supported');
  }
  if (directoryStart + directoryBytes > tailStart + end) {
    throw new ZipReadError('Damaged ZIP file (central directory)');
  }
  const directory = await bytesAt(blob, directoryStart, directoryStart + directoryBytes);
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== CENTRAL_SIGNATURE) {
      throw new ZipReadError('Damaged ZIP file (central directory)');
    }
    const flags = directory.getUint16(at + 8, true);
    const method = directory.getUint16(at + 10, true);
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    const name = new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength);
    const path = strFromU8(name, (flags & 0x8_00) === 0);
    if ((flags & 1) !== 0) throw new ZipReadError(`Encrypted entry: ${path}`);
    if (method !== 0 && method !== 8) throw new ZipReadError(`Unsupported compression: ${path}`);
    entries.push({
      path,
      method,
      crc32: directory.getUint32(at + 16, true),
      compressedSize: directory.getUint32(at + 20, true),
      size: directory.getUint32(at + 24, true),
      localOffset: directory.getUint32(at + 42, true),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Where `entry`'s data starts, read from its local header. */
async function dataStart(blob: Blob, entry: ZipEntry): Promise<number> {
  const header = await bytesAt(blob, entry.localOffset, entry.localOffset + 30);
  if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL_SIGNATURE) {
    throw new ZipReadError(`Damaged ZIP file (entry ${entry.path})`);
  }
  const start = entry.localOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  if (start + entry.compressedSize > blob.size) {
    throw new ZipReadError(`Damaged ZIP file (entry ${entry.path})`);
  }
  return start;
}

/**
 * The contents of `entry`: a slice of `blob` when stored (nothing is read), inflated when
 * deflated. Not checked against the CRC here: see {@link entryCrc32}.
 */
export async function entryBlob(blob: Blob, entry: ZipEntry): Promise<Blob> {
  const start = await dataStart(blob, entry);
  const raw = blob.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return raw;
  try {
    const inflated = inflateSync(new Uint8Array(await raw.arrayBuffer()));
    return new Blob([inflated]);
  } catch {
    throw new ZipReadError(`Damaged ZIP file (entry ${entry.path})`);
  }
}

/** The text of a (small) entry, as UTF-8. */
export async function entryText(blob: Blob, entry: ZipEntry): Promise<string> {
  return new TextDecoder().decode(await (await entryBlob(blob, entry)).arrayBuffer());
}

/** Bytes read at a time when checking a file's CRC-32. */
const CRC_READ_BYTES = 4 * 1024 * 1024;

/** The CRC-32 of `content`, read piece by piece. */
export async function blobCrc32(content: Blob): Promise<number> {
  const crc = new Crc32();
  // Read in slices, not with stream(): an entry is a slice of a part that may be pieced together
  // from blobs stored in IndexedDB, and slices read with arrayBuffer() are what the rest of this
  // reader already relies on.
  for (let start = 0; start < content.size; start += CRC_READ_BYTES) {
    const end = Math.min(content.size, start + CRC_READ_BYTES);
    crc.update(new Uint8Array(await content.slice(start, end).arrayBuffer()));
  }
  return crc.value();
}
