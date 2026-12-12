/**
 * The export format, version 1: what a JSON export and the files of a split ZIP hold, and how an
 * import checks them before anything is written (DECISIONS › Import, export and merge,
 * Phase 4 planning).
 *
 * - A **JSON export** is one file: `{ manifest, data }`, with no media bytes.
 * - A **ZIP export** is one or more parts of media files. The last part also holds
 *   `manifest.json` and `data.json`, written once every file is (so the data describes the files
 *   as exported). Every part ends with `part.json`, which lists that part's files with their sizes
 *   and CRC-32, and says whether it is the last part (so a missing part is noticed).
 *
 * Derived stores (links, summaries, roll-ups), history and device settings (overrides, list
 * columns, theme, name) are never exported.
 *
 * @packageDocumentation
 */
import { z } from 'zod';
import {
  isoTimeSchema,
  mediaItemSchema,
  recordEnvelopeSchema,
  userAttributeSchema,
} from '../../domain/index.ts';

/** Marks a file as a Controls Atlas export. */
export const EXPORT_FORMAT = 'controls-atlas-export';

/** The format version this app writes, and the newest it reads. */
export const EXPORT_FORMAT_VERSION = 1;

/** File names inside a ZIP part. */
export const MANIFEST_FILE = 'manifest.json';
export const DATA_FILE = 'data.json';
export const PART_FILE = 'part.json';

/** What an export holds of each media item's bytes. */
export const MEDIA_CONTENTS = ['none', 'originals', 'reduced'] as const;

/** `none` (JSON export), `originals`, or `reduced` (photos re-encoded, DECISIONS › Reduced size). */
export type MediaContents = (typeof MEDIA_CONTENTS)[number];

const id = z.string().min(1);
const count = z.int().nonnegative();

/** What was exported: the whole project, or one Area (DECISIONS › Export by Area). */
export const exportScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('project') }),
  z.strictObject({ kind: z.literal('area'), areaId: id, areaName: z.string() }),
]);

/** What was exported. */
export type ExportScope = z.infer<typeof exportScopeSchema>;

/** Checks `manifest.json` (or a JSON export's `manifest`). */
export const manifestSchema = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  formatVersion: z.literal(EXPORT_FORMAT_VERSION),
  /** Random ID of this export (UUIDv7); every part of a ZIP carries it. */
  exportId: id,
  appVersion: z.string(),
  exportedAt: isoTimeSchema,
  /** User name. */
  exportedBy: z.string(),
  deviceId: id,
  project: z.strictObject({ id, name: z.string() }),
  scope: exportScopeSchema,
  /**
   * The class versions of the app that exported (class ID → version). No record may be newer
   * than its class here.
   */
  classVersions: z.record(z.string(), z.int().positive()),
  media: z.enum(MEDIA_CONTENTS),
  counts: z.strictObject({
    records: count,
    mediaItems: count,
    /** Media originals and thumbnails in the ZIP's parts; 0 for a JSON export. */
    mediaFiles: count,
  }),
  /** SHA-256 (lower-case hex) of `data.json`'s bytes: `JSON.stringify(data)` as UTF-8. */
  dataSha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** An export's manifest. */
export type Manifest = z.infer<typeof manifestSchema>;

/** Checks `data.json` (or a JSON export's `data`). */
export const exportDataSchema = z.strictObject({
  /** Every record in scope, the project record and tombstones included. */
  records: z.array(recordEnvelopeSchema),
  /** Every media item of those records, tombstones included. */
  media: z.array(mediaItemSchema),
  /** Each class's custom field definitions, in display order, retired ones included. */
  userAttributes: z.record(z.string(), z.array(userAttributeSchema)),
});

/** An export's data. */
export type ExportData = z.infer<typeof exportDataSchema>;

/** Checks `part.json`, the last file of every ZIP part. */
export const partIndexSchema = z.strictObject({
  exportId: id,
  /** 1 for the first part. */
  part: z.int().positive(),
  last: z.boolean(),
  /** This part's other files, in the order written. */
  files: z.array(
    z.strictObject({
      path: z.string().min(1),
      bytes: count,
      crc32: z.int().min(0).max(0xff_ff_ff_ff),
    }),
  ),
});

/** One ZIP part's index. */
export type PartIndex = z.infer<typeof partIndexSchema>;

/** Checks a JSON export file. */
export const jsonExportSchema = z.strictObject({
  manifest: manifestSchema,
  data: exportDataSchema,
});

/** A JSON export. */
export type JsonExport = z.infer<typeof jsonExportSchema>;

/** Something wrong with an export, at a dotted path (`data.records.3.classId`). */
export interface FormatProblem {
  readonly path: string;
  readonly message: string;
}

/** A checked value, or what is wrong with it. */
export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly FormatProblem[] };

function fail<T>(problems: readonly FormatProblem[]): Parsed<T> {
  return { ok: false, problems };
}

/** Runs `schema` and turns Zod's issues into problems under `prefix`. */
function check<T>(schema: z.ZodType<T>, value: unknown, prefix: string): Parsed<T> {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, value: result.data };
  return fail(
    result.error.issues.map((issue) => ({
      path: [prefix, ...issue.path.map(String)].filter((part) => part !== '').join('.'),
      message: issue.message,
    })),
  );
}

/**
 * Checks that `value` claims to be an export this app can read, before its shape is checked:
 * a newer format is refused with a clear reason rather than a list of unknown keys.
 */
function formatProblems(value: unknown, path: string): FormatProblem[] {
  if (typeof value !== 'object' || value === null || !('format' in value)) {
    return [{ path, message: 'Not a Controls Atlas export' }];
  }
  if (value.format !== EXPORT_FORMAT) return [{ path, message: 'Not a Controls Atlas export' }];
  const version = 'formatVersion' in value ? value.formatVersion : undefined;
  if (typeof version === 'number' && version > EXPORT_FORMAT_VERSION) {
    return [
      {
        path,
        message: `Made by a newer version of the app (format ${String(version)}); update the app first`,
      },
    ];
  }
  return [];
}

/** Checks a manifest: an export this app can read, of the right shape. */
export function parseManifest(value: unknown, path = ''): Parsed<Manifest> {
  const problems = formatProblems(value, path);
  return problems.length > 0 ? fail(problems) : check(manifestSchema, value, path);
}

/** Checks a part index (`part.json`). */
export function parsePartIndex(value: unknown): Parsed<PartIndex> {
  return check(partIndexSchema, value, '');
}

/** Checks export data on its own and against its manifest ({@link exportDataProblems}). */
export function parseExportData(value: unknown, manifest: Manifest, path = ''): Parsed<ExportData> {
  const parsed = check(exportDataSchema, value, path);
  if (!parsed.ok) return parsed;
  const problems = exportDataProblems(manifest, parsed.value, path);
  return problems.length > 0 ? fail(problems) : parsed;
}

/** Checks a JSON export file: its manifest first, then its data against it. */
export function parseJsonExport(value: unknown): Parsed<JsonExport> {
  if (typeof value !== 'object' || value === null || !('manifest' in value)) {
    return fail([{ path: '', message: 'Not a Controls Atlas export' }]);
  }
  const manifest = parseManifest(value.manifest, 'manifest');
  if (!manifest.ok) return manifest;
  const data = parseExportData('data' in value ? value.data : undefined, manifest.value, 'data');
  if (!data.ok) return data;
  const extra = Object.keys(value).filter((key) => key !== 'manifest' && key !== 'data');
  if (extra.length > 0) {
    return fail(extra.map((key) => ({ path: key, message: 'Unknown key' })));
  }
  return { ok: true, value: { manifest: manifest.value, data: data.value } };
}

/**
 * What a well-shaped `data` gets wrong against its `manifest`: rows of another project, repeated
 * IDs, media of a record not in the export, a record newer than its class version, or counts that
 * do not match.
 */
export function exportDataProblems(
  manifest: Manifest,
  data: ExportData,
  path = '',
): FormatProblem[] {
  const problems: FormatProblem[] = [];
  const at = (...parts: (string | number)[]) =>
    [path, ...parts.map(String)].filter((part) => part !== '').join('.');
  const projectId = manifest.project.id;
  const recordIds = new Set<string>();
  data.records.forEach((record, index) => {
    if (record.projectId !== projectId) {
      problems.push({ path: at('records', index, 'projectId'), message: 'Another project' });
    }
    if (recordIds.has(record.id)) {
      problems.push({ path: at('records', index, 'id'), message: 'Repeated record ID' });
    }
    recordIds.add(record.id);
    const version = manifest.classVersions[record.classId];
    if (version === undefined) {
      problems.push({ path: at('records', index, 'classId'), message: 'Class not in manifest' });
    } else if (record.schemaVersion > version) {
      problems.push({
        path: at('records', index, 'schemaVersion'),
        message: 'Newer than its class version in the manifest',
      });
    }
  });
  if (!recordIds.has(projectId)) {
    problems.push({ path: at('records'), message: 'The project record is missing' });
  }
  const mediaIds = new Set<string>();
  data.media.forEach((item, index) => {
    if (item.projectId !== projectId) {
      problems.push({ path: at('media', index, 'projectId'), message: 'Another project' });
    }
    if (mediaIds.has(item.id)) {
      problems.push({ path: at('media', index, 'id'), message: 'Repeated media ID' });
    }
    mediaIds.add(item.id);
    if (!recordIds.has(item.recordId)) {
      problems.push({ path: at('media', index, 'recordId'), message: 'Record not in export' });
    }
  });
  if (manifest.media === 'none' && manifest.counts.mediaFiles > 0) {
    problems.push({ path: at('media'), message: 'Media files counted, but none exported' });
  }
  if (manifest.counts.records !== data.records.length) {
    problems.push({ path: at('records'), message: 'Count differs from the manifest' });
  }
  if (manifest.counts.mediaItems !== data.media.length) {
    problems.push({ path: at('media'), message: 'Count differs from the manifest' });
  }
  return problems;
}
