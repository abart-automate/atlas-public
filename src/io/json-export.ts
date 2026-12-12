/**
 * The JSON export (Phase 4 A3): one file, `{ manifest, data }`, holding everything except media
 * bytes (DECISIONS › JSON and ZIP contents). The ZIP export builds its manifest and data here too.
 *
 * @packageDocumentation
 */
import { recordKeys, recordValues } from '../domain/index.ts';
import type { ExportSnapshot } from '../persistence/export-snapshot.ts';
import {
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  type ExportData,
  type ExportScope,
  type Manifest,
  type MediaContents,
} from './format/export-format.ts';

/** Who exports, when, and what the export holds besides the snapshot. */
export interface ExportDetails {
  readonly exportId: string;
  readonly appVersion: string;
  /** ISO time. */
  readonly exportedAt: string;
  readonly exportedBy: string;
  readonly deviceId: string;
  readonly media: MediaContents;
  /** Media originals and thumbnails the ZIP's parts will hold; 0 for a JSON export. */
  readonly mediaFiles: number;
}

/** An export's manifest and data, with `data` as the exact text written (and hashed). */
export interface BuiltExport {
  readonly manifest: Manifest;
  readonly data: ExportData;
  readonly dataText: string;
}

/** A finished JSON export file. */
export interface JsonExportFile {
  readonly fileName: string;
  readonly text: string;
}

/** The scope of `snapshot`: the project, or the Area it was read for. */
export function scopeOf(snapshot: ExportSnapshot, areaId: string | undefined): ExportScope {
  if (areaId === undefined) return { kind: 'project' };
  const area = snapshot.records.find((record) => record.id === areaId);
  const areaName = area === undefined ? '' : recordKeys(recordValues(area)).name;
  return { kind: 'area', areaId, areaName };
}

/** Lower-case hex SHA-256 of `text` as UTF-8. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Builds the manifest and data of an export of `snapshot` (of Area `areaId`, if given). */
export async function buildExport(
  snapshot: ExportSnapshot,
  details: ExportDetails,
  areaId?: string,
): Promise<BuiltExport> {
  const data: ExportData = {
    records: [...snapshot.records],
    media: [...snapshot.media],
    userAttributes: Object.fromEntries(
      Object.entries(snapshot.userAttributes).map(([classId, list]) => [classId, [...list]]),
    ),
  };
  const dataText = JSON.stringify(data);
  const manifest: Manifest = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportId: details.exportId,
    appVersion: details.appVersion,
    exportedAt: details.exportedAt,
    exportedBy: details.exportedBy,
    deviceId: details.deviceId,
    project: { id: snapshot.project.id, name: recordKeys(recordValues(snapshot.project)).name },
    scope: scopeOf(snapshot, areaId),
    classVersions: { ...snapshot.classVersions },
    media: details.media,
    counts: {
      records: data.records.length,
      mediaItems: data.media.length,
      mediaFiles: details.mediaFiles,
    },
    dataSha256: await sha256Hex(dataText),
  };
  return { manifest, data, dataText };
}

/** `text` as a short, safe piece of a file name: letters and digits joined by hyphens. */
function slug(text: string, fallback: string): string {
  const cleaned = text
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return cleaned === '' ? fallback : cleaned;
}

/**
 * The file name of an export made at `at` (local time): `Plant-1-20261212-1405.atlas.json`, with
 * the Area's name after the project's for an Area export. `extension` is everything after the
 * stamp, so ZIP parts can add their part number.
 */
export function exportFileName(
  manifest: Pick<Manifest, 'project' | 'scope'>,
  at: Date,
  extension: string,
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${String(at.getFullYear())}${pad(at.getMonth() + 1)}${pad(at.getDate())}-` +
    `${pad(at.getHours())}${pad(at.getMinutes())}`;
  const area = manifest.scope.kind === 'area' ? [slug(manifest.scope.areaName, 'Area')] : [];
  return [slug(manifest.project.name, 'Project'), ...area, stamp].join('-') + extension;
}

/** A JSON export of `snapshot`: no media bytes, so `media: 'none'`. */
export async function jsonExport(
  snapshot: ExportSnapshot,
  details: Omit<ExportDetails, 'media' | 'mediaFiles'>,
  areaId?: string,
): Promise<JsonExportFile> {
  const built = await buildExport(snapshot, { ...details, media: 'none', mediaFiles: 0 }, areaId);
  // Written by hand around the hashed data text, so the file holds exactly the bytes hashed.
  const text = `{"manifest":${JSON.stringify(built.manifest)},"data":${built.dataText}}`;
  return {
    fileName: exportFileName(built.manifest, new Date(details.exportedAt), '.atlas.json'),
    text,
  };
}
