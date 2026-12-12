import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS, type MediaItem, type RecordEnvelope } from '../domain/index.ts';
import { testDatabase } from '../persistence/__fixtures__/test-database.ts';
import { exportSnapshot, type ExportSnapshot } from '../persistence/export-snapshot.ts';
import { parseJsonExport } from './format/export-format.ts';
import { exportFileName, jsonExport, sha256Hex } from './json-export.ts';

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const AT = '2026-12-12T10:00:00.000Z';

function stored(id: string, classId: string, data: Record<string, unknown>): RecordEnvelope {
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data,
    userData: id === 'd1' ? { torque: 'Five' } : {},
    createdAt: AT,
    createdBy: 'Ann',
    updatedAt: AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: { name: AT },
    deleted: id === 'd2',
  };
}

const photo: MediaItem = {
  id: 'm1',
  projectId: 'p1',
  recordId: 'd1',
  slotPath: 'deviceFront',
  kind: 'image',
  mime: 'image/jpeg',
  fileName: 'IMG_1.jpg',
  bytes: 10,
  width: 3024,
  height: 4032,
  orientation: 6,
  capturedAt: AT,
  capturedBy: 'Ann',
  caption: 'Front – “nameplate”',
  blobKey: 'blob-1',
  thumbKey: 'thumb-1',
  createdAt: AT,
  updatedAt: AT,
  updatedBy: 'Ann',
  deviceId: 'device-0',
  stamps: {},
  deleted: false,
};

async function snapshot(areaId?: string): Promise<ExportSnapshot> {
  const db = testDatabase();
  await db.records.bulkPut([
    stored('p1', 'project', { name: 'Plant 1 / North' }),
    stored('a1', 'area', { name: 'Line #2' }),
    stored('d1', 'device', { name: 'VFD', area: ['a1'] }),
    stored('d2', 'device', { name: 'Removed', area: ['a1'] }),
  ]);
  await db.media.put(photo);
  await db.userAttributes.put({
    classId: 'device',
    attributes: [{ id: 'torque', label: 'Torque', type: 'text' }],
  });
  const result = await exportSnapshot(
    db,
    schema,
    'p1',
    areaId === undefined ? { kind: 'project' } : { kind: 'area', areaId },
  );
  if (!result.ok) throw new Error(result.reason);
  return result.snapshot;
}

const details = {
  exportId: 'e1',
  appVersion: '0.0.0',
  exportedAt: '2026-12-12T14:05:00.000Z',
  exportedBy: 'Ann',
  deviceId: 'device-0',
};

describe('jsonExport', () => {
  it('round-trips everything but media bytes through a valid export file', async () => {
    const source = await snapshot();
    const file = await jsonExport(source, details);
    const raw: unknown = JSON.parse(file.text);
    const parsed = parseJsonExport(raw);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    const { manifest, data } = parsed.value;
    expect(data.records).toEqual(source.records);
    expect(data.media).toEqual(source.media);
    expect(data.userAttributes).toEqual(source.userAttributes);
    expect(manifest).toMatchObject({
      exportId: 'e1',
      project: { id: 'p1', name: 'Plant 1 / North' },
      scope: { kind: 'project' },
      media: 'none',
      counts: { records: 4, mediaItems: 1, mediaFiles: 0 },
    });
    expect(manifest.classVersions).toEqual(source.classVersions);
  });

  it('hashes the data exactly as written', async () => {
    const file = await jsonExport(await snapshot(), details);
    const raw = JSON.parse(file.text) as { manifest: { dataSha256: string }; data: unknown };
    expect(await sha256Hex(JSON.stringify(raw.data))).toBe(raw.manifest.dataSha256);
    const dataText = file.text.slice(file.text.indexOf('"data":') + 7, -1);
    expect(await sha256Hex(dataText)).toBe(raw.manifest.dataSha256);
  });

  it('names an Area export by project, Area and local time', async () => {
    const file = await jsonExport(await snapshot('a1'), details, 'a1');
    const parsed = parseJsonExport(JSON.parse(file.text));
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    expect(parsed.value.manifest.scope).toEqual({
      kind: 'area',
      areaId: 'a1',
      areaName: 'Line #2',
    });
    const at = new Date(details.exportedAt);
    const hhmm = `${String(at.getHours()).padStart(2, '0')}${String(at.getMinutes()).padStart(2, '0')}`;
    expect(file.fileName).toBe(
      `Plant-1-North-Line-2-${String(at.getFullYear())}1212-${hhmm}.atlas.json`,
    );
  });
});

describe('exportFileName', () => {
  it('falls back when a name has nothing usable, and keeps it short', async () => {
    const file = await jsonExport(await snapshot(), details);
    const manifest = parseJsonExport(JSON.parse(file.text));
    if (!manifest.ok) throw new Error('bad');
    const at = new Date(2026, 0, 2, 3, 4);
    const blank = { ...manifest.value.manifest, project: { id: 'p1', name: ' / ' } };
    expect(exportFileName(blank, at, '.zip')).toBe('Project-20260102-0304.zip');
    const area = {
      ...blank,
      project: { id: 'p1', name: 'Ünïcode Plant ' + 'x'.repeat(60) },
      scope: { kind: 'area' as const, areaId: 'a1', areaName: '' },
    };
    const name = exportFileName(area, at, '');
    expect(name.startsWith('Ünïcode-Plant-xxxx')).toBe(true);
    expect(name.endsWith('-Area-20260102-0304')).toBe(true);
    expect(name.split('-Area-')[0]).toHaveLength(40);
  });
});
