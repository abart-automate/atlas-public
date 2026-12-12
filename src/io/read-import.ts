/**
 * Reading an import (Phase 4 C1): one JSON export, or the ZIP parts of one export picked together
 * in any order. Everything is checked before anything is written: each part's index, that the
 * parts belong together and none is missing, picked twice or extra, every file's size and CRC-32,
 * the manifest, and the data against its SHA-256 and its manifest. Media files come back as
 * slices of the picked files, so nothing large is held in memory.
 *
 * @packageDocumentation
 */
import {
  DATA_FILE,
  MANIFEST_FILE,
  PART_FILE,
  parseExportData,
  parseJsonExport,
  parseManifest,
  parsePartIndex,
  type ExportData,
  type FormatProblem,
  type Manifest,
  type PartIndex,
} from './format/export-format.ts';
import type { ByteProgress } from '../persistence/record-repository.ts';
import { sha256Hex } from './json-export.ts';
import {
  blobCrc32,
  entryBlob,
  entryText,
  zipEntries,
  ZipReadError,
  type ZipEntry,
} from './zip/zip-reader.ts';

/** A picked file (a `File` fits). */
export interface PickedFile {
  readonly name: string;
  readonly blob: Blob;
}

/** Something wrong with the picked files; `file` names the one it is about, when it is one. */
export interface ImportProblem {
  readonly file?: string;
  readonly message: string;
}

/** A checked import, ready for the dry run. */
export interface ReadImport {
  readonly kind: 'json' | 'zip';
  readonly manifest: Manifest;
  readonly data: ExportData;
  /** Media originals and thumbnails by blob key (empty for a JSON export). */
  readonly blobs: ReadonlyMap<string, Blob>;
}

/** A checked import, or every problem found. */
export type ImportRead =
  | { readonly ok: true; readonly value: ReadImport }
  | { readonly ok: false; readonly problems: readonly ImportProblem[] };

/** Progress of the checksum pass: bytes checked of the media bytes in all parts. */
export type ImportProgress = ByteProgress;

const ZIP_START = [0x50, 0x4b]; // "PK"

function failed(problems: readonly ImportProblem[]): ImportRead {
  return { ok: false, problems };
}

function fromFormat(file: string | undefined, problems: readonly FormatProblem[]): ImportProblem[] {
  return problems.map((problem) => ({
    ...(file === undefined ? {} : { file }),
    message: problem.path === '' ? problem.message : `${problem.path}: ${problem.message}`,
  }));
}

async function isZip(blob: Blob): Promise<boolean> {
  const start = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return start[0] === ZIP_START[0] && start[1] === ZIP_START[1];
}

/** Reads and checks the picked files of one export. */
export async function readImport(
  files: readonly PickedFile[],
  onProgress?: ImportProgress,
): Promise<ImportRead> {
  if (files.length === 0) return failed([{ message: 'No file picked' }]);
  const zips = await Promise.all(files.map((file) => isZip(file.blob)));
  if (zips.every((zip) => !zip)) {
    if (files.length > 1) {
      return failed([{ message: 'Pick one JSON export, or the ZIP parts of one export' }]);
    }
    return readJson(files[0] as PickedFile); // length is 1
  }
  if (zips.some((zip) => !zip)) {
    return failed(
      files
        .filter((_, index) => zips[index] !== true)
        .map((file) => ({ file: file.name, message: 'Not a ZIP part' })),
    );
  }
  return readZip(files, onProgress);
}

async function readJson(file: PickedFile): Promise<ImportRead> {
  let raw: unknown;
  try {
    raw = JSON.parse(await file.blob.text());
  } catch {
    return failed([{ file: file.name, message: 'Not a Controls Atlas export (not JSON)' }]);
  }
  const parsed = parseJsonExport(raw);
  if (!parsed.ok) return failed(fromFormat(file.name, parsed.problems));
  // Hash the data as read, before Zod (which may reorder keys).
  const rawData = (raw as { data: unknown }).data;
  if ((await sha256Hex(JSON.stringify(rawData))) !== parsed.value.manifest.dataSha256) {
    return failed([{ file: file.name, message: 'Damaged: the data does not match its checksum' }]);
  }
  return { ok: true, value: { kind: 'json', ...parsed.value, blobs: new Map() } };
}

/** One picked ZIP part, its entries and its index. */
interface Part {
  readonly file: PickedFile;
  readonly entries: ReadonlyMap<string, ZipEntry>;
  readonly index: PartIndex;
}

async function readPart(file: PickedFile): Promise<Part | ImportProblem> {
  let entries: ZipEntry[];
  try {
    entries = await zipEntries(file.blob);
  } catch (error) {
    if (error instanceof ZipReadError) return { file: file.name, message: error.message };
    throw error;
  }
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const indexEntry = byPath.get(PART_FILE);
  if (indexEntry === undefined) {
    return { file: file.name, message: 'Not a part of a Controls Atlas export' };
  }
  let index: PartIndex;
  try {
    const parsed = parsePartIndex(JSON.parse(await entryText(file.blob, indexEntry)));
    if (!parsed.ok) return { file: file.name, message: 'Damaged part index' };
    index = parsed.value;
  } catch {
    return { file: file.name, message: 'Damaged part index' };
  }
  return { file, entries: byPath, index };
}

/** Which parts are missing, picked twice, extra or from another export. */
function setProblems(parts: readonly Part[]): ImportProblem[] {
  const problems: ImportProblem[] = [];
  const exportId = parts[0]?.index.exportId;
  for (const part of parts) {
    if (part.index.exportId !== exportId) {
      problems.push({ file: part.file.name, message: 'From a different export than the others' });
    }
  }
  if (problems.length > 0) return problems;
  const byNumber = new Map<number, Part[]>();
  for (const part of parts)
    byNumber.set(part.index.part, [...(byNumber.get(part.index.part) ?? []), part]);
  for (const [number, same] of byNumber) {
    if (same.length > 1) {
      problems.push({
        message: `Part ${String(number)} picked twice: ${same.map((part) => part.file.name).join(', ')}`,
      });
    }
  }
  const last = parts.find((part) => part.index.last);
  if (last === undefined) {
    problems.push({ message: 'The last part is missing' });
    return problems;
  }
  const total = last.index.part;
  for (let number = 1; number <= total; number += 1) {
    if (!byNumber.has(number)) {
      problems.push({ message: `Part ${String(number)} of ${String(total)} is missing` });
    }
  }
  for (const part of parts) {
    if (part.index.part > total) {
      problems.push({
        file: part.file.name,
        message: `Part ${String(part.index.part)} is after the last part (${String(total)})`,
      });
    }
  }
  return problems;
}

/** Checks each listed file's presence, size and CRC-32, and that nothing unlisted is there. */
async function fileProblems(
  parts: readonly Part[],
  onProgress: ImportProgress | undefined,
): Promise<ImportProblem[]> {
  const problems: ImportProblem[] = [];
  const total = parts.reduce(
    (sum, part) => sum + part.index.files.reduce((size, file) => size + file.bytes, 0),
    0,
  );
  let checked = 0;
  for (const part of parts) {
    const listed = new Set(part.index.files.map((file) => file.path));
    for (const path of part.entries.keys()) {
      if (path !== PART_FILE && !listed.has(path)) {
        problems.push({ file: part.file.name, message: `Unexpected file ${path}` });
      }
    }
    for (const file of part.index.files) {
      const entry = part.entries.get(file.path);
      if (entry === undefined) {
        problems.push({ file: part.file.name, message: `Missing file ${file.path}` });
        continue;
      }
      let damaged = entry.size !== file.bytes || entry.crc32 !== file.crc32;
      if (!damaged) {
        try {
          const content = await entryBlob(part.file.blob, entry);
          damaged = content.size !== file.bytes || (await blobCrc32(content)) !== file.crc32;
        } catch (error) {
          if (!(error instanceof ZipReadError)) throw error;
          damaged = true;
        }
      }
      if (damaged) problems.push({ file: part.file.name, message: `Damaged file ${file.path}` });
      checked += file.bytes;
      onProgress?.({ bytes: checked, total });
    }
  }
  return problems;
}

/** The blob key a media path holds: `media/<key>.<ext>` or `thumbs/<key>.jpg`. */
function keyOfPath(path: string, keys: ReadonlySet<string>): string | undefined {
  const match = /^(?:media|thumbs)\/(.+)$/.exec(path);
  if (match === null) return undefined;
  const rest = match[1] as string; // the group always matches
  if (keys.has(rest)) return rest;
  const bare = rest.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  return keys.has(bare) ? bare : undefined;
}

async function readZip(
  files: readonly PickedFile[],
  onProgress: ImportProgress | undefined,
): Promise<ImportRead> {
  const read = await Promise.all(files.map(readPart));
  const unreadable = read.filter((part): part is ImportProblem => 'message' in part);
  if (unreadable.length > 0) return failed(unreadable);
  const parts = (read as Part[]).sort((a, b) => a.index.part - b.index.part);
  const setIssues = setProblems(parts);
  if (setIssues.length > 0) return failed(setIssues);
  const damaged = await fileProblems(parts, onProgress);
  if (damaged.length > 0) return failed(damaged);

  const last = parts[parts.length - 1] as Part; // setProblems found the last part
  const at = last.file.name;
  const manifestEntry = last.entries.get(MANIFEST_FILE);
  const dataEntry = last.entries.get(DATA_FILE);
  if (manifestEntry === undefined || dataEntry === undefined) {
    return failed([{ file: at, message: 'The manifest or data is missing from the last part' }]);
  }
  let manifest: Manifest;
  let dataText: string;
  let rawData: unknown;
  try {
    const parsed = parseManifest(JSON.parse(await entryText(last.file.blob, manifestEntry)));
    if (!parsed.ok) return failed(fromFormat(at, parsed.problems));
    manifest = parsed.value;
    dataText = await entryText(last.file.blob, dataEntry);
    rawData = JSON.parse(dataText);
  } catch {
    return failed([{ file: at, message: 'Damaged manifest or data (not JSON)' }]);
  }
  if (manifest.exportId !== last.index.exportId) {
    return failed([{ file: at, message: 'The manifest is from a different export' }]);
  }
  if ((await sha256Hex(dataText)) !== manifest.dataSha256) {
    return failed([{ file: at, message: 'Damaged: the data does not match its checksum' }]);
  }
  const data = parseExportData(rawData, manifest, 'data');
  if (!data.ok) return failed(fromFormat(at, data.problems));

  const keys = new Set(
    data.value.media.flatMap((item) =>
      item.thumbKey === undefined ? [item.blobKey] : [item.blobKey, item.thumbKey],
    ),
  );
  const blobs = new Map<string, Blob>();
  const problems: ImportProblem[] = [];
  let mediaFiles = 0;
  for (const part of parts) {
    for (const file of part.index.files) {
      if (file.path === MANIFEST_FILE || file.path === DATA_FILE) continue;
      mediaFiles += 1;
      const key = keyOfPath(file.path, keys);
      const entry = part.entries.get(file.path);
      if (key === undefined || entry === undefined) {
        problems.push({ file: part.file.name, message: `${file.path} belongs to no media item` });
        continue;
      }
      blobs.set(key, await entryBlob(part.file.blob, entry));
    }
  }
  if (mediaFiles !== manifest.counts.mediaFiles) {
    problems.push({
      message: `The manifest counts ${String(manifest.counts.mediaFiles)} media files, the parts hold ${String(mediaFiles)}`,
    });
  }
  if (problems.length > 0) return failed(problems);
  return { ok: true, value: { kind: 'zip', manifest, data: data.value, blobs } };
}
