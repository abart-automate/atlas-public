import { describe, expect, it } from 'vitest';
import type { MediaItem, RecordEnvelope } from '../../domain/index.ts';
import {
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  type ExportData,
  type FormatProblem,
  type Manifest,
  type Parsed,
  parseExportData,
  parseJsonExport,
  parseManifest,
  parsePartIndex,
} from './export-format.ts';

const AT = '2026-12-12T10:00:00.000Z';

function record(id: string, classId: string, overrides: Partial<RecordEnvelope> = {}) {
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data: {},
    userData: {},
    createdAt: AT,
    createdBy: 'Ana',
    updatedAt: AT,
    updatedBy: 'Ana',
    deviceId: 'd1',
    stamps: {},
    deleted: false,
    ...overrides,
  } satisfies RecordEnvelope;
}

function mediaItem(id: string, recordId: string, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    projectId: 'p1',
    recordId,
    slotPath: 'photos',
    kind: 'image',
    mime: 'image/jpeg',
    fileName: 'IMG_1.jpg',
    bytes: 1000,
    capturedAt: AT,
    capturedBy: 'Ana',
    caption: '',
    blobKey: `blob-${id}`,
    createdAt: AT,
    updatedAt: AT,
    updatedBy: 'Ana',
    deviceId: 'd1',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

function data(): ExportData {
  return {
    records: [record('p1', 'project'), record('r1', 'panel', { deleted: true })],
    media: [mediaItem('m1', 'r1')],
    userAttributes: { panel: [{ id: 'torque', label: 'Torque', type: 'text' }] },
  };
}

function manifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportId: 'e1',
    appVersion: '0.0.0',
    exportedAt: AT,
    exportedBy: 'Ana',
    deviceId: 'd1',
    project: { id: 'p1', name: 'Plant 1' },
    scope: { kind: 'project' },
    classVersions: { project: 1, panel: 1 },
    media: 'none',
    counts: { records: 2, mediaItems: 1, mediaFiles: 0 },
    dataSha256: 'a'.repeat(64),
    ...overrides,
  };
}

/** The problems of a failed parse, or a failure when it passed. */
function problemsOf<T>(parsed: Parsed<T>): readonly FormatProblem[] {
  if (parsed.ok) throw new Error('Expected problems');
  return parsed.problems;
}

describe('parseManifest', () => {
  it('accepts a project and an Area manifest', () => {
    expect(parseManifest(manifest()).ok).toBe(true);
    const area = manifest({ scope: { kind: 'area', areaId: 'a1', areaName: 'Line 1' } });
    expect(parseManifest(area)).toEqual({ ok: true, value: area });
  });

  it.each([null, 3, 'text', {}, { format: 'zip' }])('refuses %j as not an export', (value) => {
    expect(problemsOf(parseManifest(value))).toEqual([
      { path: '', message: 'Not a Controls Atlas export' },
    ]);
  });

  it('refuses a newer format with a reason, before its shape', () => {
    const newer = { format: EXPORT_FORMAT, formatVersion: 2, somethingNew: true };
    expect(problemsOf(parseManifest(newer, 'manifest'))).toEqual([
      {
        path: 'manifest',
        message: 'Made by a newer version of the app (format 2); update the app first',
      },
    ]);
  });

  it('names the path of a bad or unknown key', () => {
    const bad = { ...manifest(), dataSha256: 'nope', extra: 1 };
    const paths = problemsOf(parseManifest(bad)).map((problem) => problem.path);
    expect(paths).toEqual(expect.arrayContaining(['dataSha256', '']));
    expect(problemsOf(parseManifest({ ...manifest(), counts: { records: -1 } })).length).toBe(3);
  });
});

describe('parseExportData', () => {
  it('accepts data that matches its manifest', () => {
    expect(parseExportData(data(), manifest())).toEqual({ ok: true, value: data() });
  });

  it('checks every record, media item and custom field strictly', () => {
    const bad = data();
    const value = {
      ...bad,
      records: [{ ...bad.records[0], extra: true }, bad.records[1]],
      userAttributes: { panel: [{ id: 'x', label: 'X', type: 'colour' }] },
    };
    const paths = problemsOf(parseExportData(value, manifest(), 'data')).map((p) => p.path);
    expect(paths).toEqual(['data.records.0', 'data.userAttributes.panel.0.type']);
  });

  it('finds rows that do not fit the manifest', () => {
    const value: ExportData = {
      records: [
        record('r1', 'panel', { projectId: 'p2' }),
        record('r1', 'panel', { schemaVersion: 2 }),
        record('r2', 'unknownClass'),
      ],
      media: [mediaItem('m1', 'r9', { projectId: 'p2' }), mediaItem('m1', 'r1')],
      userAttributes: {},
    };
    const problems = problemsOf(
      parseExportData(
        value,
        manifest({ media: 'none', counts: { ...manifest().counts, mediaFiles: 4 } }),
      ),
    );
    expect(problems).toEqual([
      { path: 'records.0.projectId', message: 'Another project' },
      { path: 'records.1.id', message: 'Repeated record ID' },
      { path: 'records.1.schemaVersion', message: 'Newer than its class version in the manifest' },
      { path: 'records.2.classId', message: 'Class not in manifest' },
      { path: 'records', message: 'The project record is missing' },
      { path: 'media.0.projectId', message: 'Another project' },
      { path: 'media.0.recordId', message: 'Record not in export' },
      { path: 'media.1.id', message: 'Repeated media ID' },
      { path: 'media', message: 'Media files counted, but none exported' },
      { path: 'records', message: 'Count differs from the manifest' },
      { path: 'media', message: 'Count differs from the manifest' },
    ]);
  });
});

describe('parseJsonExport', () => {
  it('accepts a JSON export', () => {
    const file = { manifest: manifest(), data: data() };
    expect(parseJsonExport(JSON.parse(JSON.stringify(file)))).toEqual({ ok: true, value: file });
  });

  it.each([null, [], { data: data() }])('refuses %j as not an export', (value) => {
    expect(problemsOf(parseJsonExport(value))[0]?.message).toBe('Not a Controls Atlas export');
  });

  it('checks the manifest, then the data, then unknown keys', () => {
    const newer = { manifest: { format: EXPORT_FORMAT, formatVersion: 9 }, data: {} };
    expect(problemsOf(parseJsonExport(newer))[0]?.path).toBe('manifest');
    expect(problemsOf(parseJsonExport({ manifest: manifest() }))).toEqual([
      { path: 'data', message: expect.any(String) as string },
    ]);
    const extra = { manifest: manifest(), data: data(), notes: 'hi' };
    expect(problemsOf(parseJsonExport(extra))).toEqual([{ path: 'notes', message: 'Unknown key' }]);
  });
});

describe('parsePartIndex', () => {
  it('accepts a part index and refuses a bad CRC-32', () => {
    const index = {
      exportId: 'e1',
      part: 1,
      last: false,
      files: [{ path: 'media/blob-1.jpg', bytes: 10, crc32: 0xffffffff }],
    };
    expect(parsePartIndex(index)).toEqual({ ok: true, value: index });
    const bad = { ...index, files: [{ path: 'x', bytes: 1, crc32: 2 ** 32 }] };
    expect(problemsOf(parsePartIndex(bad)).map((problem) => problem.path)).toEqual([
      'files.0.crc32',
    ]);
  });
});
