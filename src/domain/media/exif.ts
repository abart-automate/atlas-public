/**
 * Reads the two EXIF facts the app keeps from a photo: when it was taken and which way up it is
 * (DECISIONS › Photo metadata). Nothing else is read; GPS and camera details are ignored. Works on
 * JPEG and HEIC bytes. Missing, unknown or broken EXIF gives no facts, never an error, so a photo
 * always saves.
 *
 * In a JPEG the EXIF sits in the first segment or two. In a HEIC it may sit anywhere: when it is
 * past the bytes given, {@link exifRange} says where, so the caller can read just that slice and
 * pass it to {@link readExifBlock}.
 *
 * @packageDocumentation
 */

/** A capture time as the camera wrote it: local wall-clock time, with its offset when recorded. */
export interface ExifTime {
  /** `YYYY-MM-DDTHH:MM:SS`, local to where the photo was taken. */
  readonly local: string;
  /** `+HH:MM` or `-HH:MM`, when the camera recorded one (EXIF 2.31 `OffsetTimeOriginal`). */
  readonly offset?: string;
}

/** The facts read from a photo's EXIF; each is absent when not found or not valid. */
export interface ExifFacts {
  readonly capturedAt?: ExifTime;
  /** EXIF orientation, 1 (upright) to 8. */
  readonly orientation?: number;
}

/** Where a file's EXIF block lies, in bytes from its start. */
export interface ExifRange {
  readonly start: number;
  readonly length: number;
}

const TAG_ORIENTATION = 0x0112;
const TAG_EXIF_IFD = 0x8769;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;
const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
/** Most IFD entries ever read in one directory; guards against a corrupt count. */
const MAX_ENTRIES = 1000;

/** Reads the EXIF facts of a JPEG or HEIC file from its bytes (or its first bytes). */
export function readExif(bytes: Uint8Array): ExifFacts {
  if (isJpeg(bytes)) {
    const tiff = jpegTiff(bytes);
    return tiff === undefined ? {} : readTiff(tiff);
  }
  const range = heicExifRange(bytes);
  if (range === undefined || range.start + range.length > bytes.length) return {};
  return readExifBlock(bytes.subarray(range.start, range.start + range.length));
}

/**
 * Where the EXIF block of a HEIC file lies, from its first bytes (which must hold the `meta`
 * box), or `undefined` when it has none, is not HEIC, or uses a layout not read here.
 */
export function exifRange(bytes: Uint8Array): ExifRange | undefined {
  return isJpeg(bytes) ? undefined : heicExifRange(bytes);
}

/**
 * Reads a HEIC EXIF item's data: a 4-byte big-endian offset to the TIFF header, then the TIFF
 * data (usually after an `Exif\0\0` marker).
 */
export function readExifBlock(block: Uint8Array): ExifFacts {
  if (block.length < 4) return {};
  const skip = new DataView(block.buffer, block.byteOffset, block.byteLength).getUint32(0);
  if (4 + skip >= block.length) return {};
  return readTiff(block.subarray(4 + skip));
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let text = '';
  for (let i = start; i < start + length && i < bytes.length; i++) {
    text += String.fromCharCode(bytes[i] ?? 0);
  }
  return text;
}

/** The TIFF data inside a JPEG's APP1 `Exif\0\0` segment, if any. */
function jpegTiff(bytes: Uint8Array): Uint8Array | undefined {
  const view = viewOf(bytes);
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return undefined; // image data or end: no EXIF
    const length = view.getUint16(at + 2);
    if (length < 2) return undefined;
    const body = at + 4;
    if (marker === 0xe1 && ascii(bytes, body, 6) === 'Exif\0\0') {
      return bytes.subarray(body + 6, Math.min(bytes.length, at + 2 + length));
    }
    at += 2 + length;
  }
  return undefined;
}

/** Reads orientation and capture time from TIFF-structured EXIF data. */
function readTiff(tiff: Uint8Array): ExifFacts {
  if (tiff.length < 8) return {};
  const order = ascii(tiff, 0, 2);
  if (order !== 'II' && order !== 'MM') return {};
  const little = order === 'II';
  const view = viewOf(tiff);
  if (view.getUint16(2, little) !== 42) return {};

  const ifd0 = entries(tiff, view.getUint32(4, little), little);
  const facts: { capturedAt?: ExifTime; orientation?: number } = {};
  const orientation = ifd0.get(TAG_ORIENTATION);
  if (orientation?.type === TYPE_SHORT && orientation.count >= 1) {
    const value = view.getUint16(orientation.valueAt, little);
    if (value >= 1 && value <= 8) facts.orientation = value;
  }
  const exifPointer = ifd0.get(TAG_EXIF_IFD);
  if (exifPointer?.type === TYPE_LONG && exifPointer.count >= 1) {
    const exif = entries(tiff, view.getUint32(exifPointer.valueAt, little), little);
    const local = exifDateTime(asciiValue(tiff, view, exif.get(TAG_DATE_TIME_ORIGINAL), little));
    if (local !== undefined) {
      const offset = exifOffset(asciiValue(tiff, view, exif.get(TAG_OFFSET_TIME_ORIGINAL), little));
      facts.capturedAt = offset === undefined ? { local } : { local, offset };
    }
  }
  return facts;
}

interface IfdEntry {
  readonly type: number;
  readonly count: number;
  /** Byte position of the entry's 4-byte value field. */
  readonly valueAt: number;
}

/** The entries of the IFD at `offset`, by tag; empty when the offset is out of range. */
function entries(tiff: Uint8Array, offset: number, little: boolean): Map<number, IfdEntry> {
  const found = new Map<number, IfdEntry>();
  const view = viewOf(tiff);
  if (offset < 8 || offset + 2 > tiff.length) return found;
  const count = Math.min(view.getUint16(offset, little), MAX_ENTRIES);
  for (let i = 0; i < count; i++) {
    const at = offset + 2 + i * 12;
    if (at + 12 > tiff.length) break;
    found.set(view.getUint16(at, little), {
      type: view.getUint16(at + 2, little),
      count: view.getUint32(at + 4, little),
      valueAt: at + 8,
    });
  }
  return found;
}

/** An ASCII entry's text, without its trailing NUL; values over 4 bytes are stored elsewhere. */
function asciiValue(
  tiff: Uint8Array,
  view: DataView,
  entry: IfdEntry | undefined,
  little: boolean,
): string | undefined {
  if (entry?.type !== TYPE_ASCII || entry.count === 0) return undefined;
  const start = entry.count <= 4 ? entry.valueAt : view.getUint32(entry.valueAt, little);
  if (start + entry.count > tiff.length) return undefined;
  return ascii(tiff, start, entry.count).replace(/\0+$/, '');
}

/** `YYYY:MM:DD HH:MM:SS` as `YYYY-MM-DDTHH:MM:SS`, when it is a real date and time. */
function exifDateTime(text: string | undefined): string | undefined {
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(text ?? '');
  if (match === null) return undefined;
  const local = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}T${match[4] ?? ''}`;
  // A real time round-trips through Date unchanged; 2026-02-30 or 25:00 do not.
  const parsed = new Date(`${local}Z`);
  const real = !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 19) === local;
  return real && match[1] !== '0000' ? local : undefined;
}

/** `+HH:MM` / `-HH:MM` within ±14 hours, else `undefined`. */
function exifOffset(text: string | undefined): string | undefined {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(text ?? '');
  if (match === null) return undefined;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return minutes <= 14 * 60 && Number(match[3]) < 60 ? match[0] : undefined;
}

/**
 * The ISO time of an EXIF capture time: its own offset when it has one, else `fallbackOffset`
 * (the device's offset, `+HH:MM`, supplied by the caller since the domain has no clock or zone).
 */
export function exifTimeToIso(time: ExifTime, fallbackOffset: string): string {
  return `${time.local}${time.offset ?? fallbackOffset}`;
}

interface Box {
  readonly type: string;
  /** Start of the box's content, after its header. */
  readonly start: number;
  readonly end: number;
}

/** The boxes in `bytes[from, to)`, stopping at the first that does not fit. */
function boxes(bytes: Uint8Array, from: number, to: number): Box[] {
  const view = viewOf(bytes);
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) break;
      const big = view.getBigUint64(at + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      size = to - at; // runs to the end
    }
    if (size < header) break;
    found.push({ type: ascii(bytes, at + 4, 4), start: at + header, end: Math.min(at + size, to) });
    at += size;
  }
  return found;
}

/** Reads an unsigned integer of 0, 4 or 8 bytes (HEIC `iloc` field sizes). */
function uint(view: DataView, at: number, size: number): number | undefined {
  if (size === 0) return 0;
  if (at + size > view.byteLength) return undefined;
  if (size === 4) return view.getUint32(at);
  if (size === 8) {
    const big = view.getBigUint64(at);
    return big > BigInt(Number.MAX_SAFE_INTEGER) ? undefined : Number(big);
  }
  return undefined;
}

/**
 * Where a HEIC file's `Exif` item lies: found through `meta` › `iinf` (its item ID) and
 * `meta` › `iloc` (its file offset). Only file-offset items in one extent are read.
 */
function heicExifRange(bytes: Uint8Array): ExifRange | undefined {
  const top = boxes(bytes, 0, bytes.length);
  if (top[0]?.type !== 'ftyp') return undefined;
  const meta = top.find((box) => box.type === 'meta');
  if (meta === undefined) return undefined;
  const children = boxes(bytes, meta.start + 4, meta.end); // meta is a full box
  const iinf = children.find((box) => box.type === 'iinf');
  const iloc = children.find((box) => box.type === 'iloc');
  if (iinf === undefined || iloc === undefined) return undefined;
  const itemId = exifItemId(bytes, iinf);
  return itemId === undefined ? undefined : itemRange(bytes, iloc, itemId);
}

function exifItemId(bytes: Uint8Array, iinf: Box): number | undefined {
  const view = viewOf(bytes);
  if (iinf.start + 4 > iinf.end) return undefined;
  const version = bytes[iinf.start] ?? 0;
  const first = iinf.start + 4 + (version === 0 ? 2 : 4);
  for (const infe of boxes(bytes, first, iinf.end)) {
    if (infe.type !== 'infe' || infe.start + 4 > infe.end) continue;
    const infeVersion = bytes[infe.start] ?? 0;
    if (infeVersion < 2) continue;
    const wide = infeVersion >= 3;
    const idAt = infe.start + 4;
    const typeAt = idAt + (wide ? 4 : 2) + 2;
    if (typeAt + 4 > infe.end) continue;
    if (ascii(bytes, typeAt, 4) === 'Exif') {
      return wide ? view.getUint32(idAt) : view.getUint16(idAt);
    }
  }
  return undefined;
}

function itemRange(bytes: Uint8Array, iloc: Box, itemId: number): ExifRange | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, iloc.end);
  let at = iloc.start;
  if (at + 8 > iloc.end) return undefined;
  const version = bytes[at] ?? 0;
  const sizes = view.getUint16(at + 4);
  const offsetSize = sizes >> 12;
  const lengthSize = (sizes >> 8) & 0xf;
  const baseSize = (sizes >> 4) & 0xf;
  const indexSize = version >= 1 ? sizes & 0xf : 0;
  at += 6;
  const wide = version === 2;
  if (at + (wide ? 4 : 2) > iloc.end) return undefined;
  const itemCount = wide ? view.getUint32(at) : view.getUint16(at);
  at += wide ? 4 : 2;
  for (let i = 0; i < itemCount && at < iloc.end; i++) {
    if (at + (wide ? 4 : 2) > iloc.end) return undefined;
    const id = wide ? view.getUint32(at) : view.getUint16(at);
    at += wide ? 4 : 2;
    let method = 0;
    if (version >= 1) {
      if (at + 2 > iloc.end) return undefined;
      method = view.getUint16(at) & 0xf;
      at += 2;
    }
    at += 2; // data reference index
    const base = uint(view, at, baseSize);
    at += baseSize;
    if (base === undefined || at + 2 > iloc.end) return undefined;
    const extents = view.getUint16(at);
    at += 2;
    const ranges: ExifRange[] = [];
    for (let e = 0; e < extents; e++) {
      at += indexSize;
      const offset = uint(view, at, offsetSize);
      at += offsetSize;
      const length = uint(view, at, lengthSize);
      at += lengthSize;
      if (offset === undefined || length === undefined) return undefined;
      ranges.push({ start: base + offset, length });
    }
    if (id !== itemId) continue;
    const [only] = ranges;
    if (method !== 0 || ranges.length !== 1 || only === undefined || only.length === 0) {
      return undefined;
    }
    return only;
  }
  return undefined;
}
