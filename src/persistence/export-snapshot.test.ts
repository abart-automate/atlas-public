import { describe, expect, it } from 'vitest';
import {
  CLASSES,
  defineClass,
  createClassRegistry,
  MIGRATIONS,
  type MediaItem,
  type RecordEnvelope,
} from '../domain/index.ts';
import { testDatabase } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { exportSnapshot } from './export-snapshot.ts';

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const AT = '2026-12-12T10:00:00.000Z';

function stored(
  id: string,
  classId: string,
  data: Record<string, unknown> = {},
  overrides: Partial<RecordEnvelope> = {},
): RecordEnvelope {
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data,
    userData: {},
    createdAt: AT,
    createdBy: 'Ann',
    updatedAt: AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

function media(id: string, recordId: string, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    projectId: 'p1',
    recordId,
    slotPath: 'deviceFront',
    kind: 'image',
    mime: 'image/jpeg',
    fileName: `${id}.jpg`,
    bytes: 10,
    capturedAt: AT,
    capturedBy: 'Ann',
    caption: '',
    blobKey: `blob-${id}`,
    createdAt: AT,
    updatedAt: AT,
    updatedBy: 'Ann',
    deviceId: 'device-0',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

async function seeded(): Promise<AtlasDatabase> {
  const db = testDatabase();
  await db.records.bulkPut([
    stored('p1', 'project', { name: 'Plant' }),
    stored('a1', 'area', { name: 'Line 1' }),
    stored('b1', 'area', { name: 'Line 2' }),
    stored('d1', 'device', { name: 'VFD', area: ['a1'] }),
    stored('d2', 'device', { name: 'Gone', area: ['a1'] }, { deleted: true }),
    stored('d3', 'device', { name: 'Elsewhere', area: ['b1'] }),
    stored('bad', 'device', { name: 'Damaged' }, { createdAt: 'yesterday' }),
    stored('q1', 'project', { name: 'Other project' }, { projectId: 'q1' }),
  ]);
  await db.media.bulkPut([
    media('m1', 'd1'),
    media('m2', 'd2', { deleted: true }),
    media('m3', 'd3'),
    media('m4', 'q1', { projectId: 'q1' }),
  ]);
  await db.userAttributes.bulkPut([
    { classId: 'device', attributes: [{ id: 'torque', label: 'Torque', type: 'text' }, { id: 7 }] },
  ]);
  return db;
}

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id).sort();

describe('exportSnapshot', () => {
  it('reads the whole project, tombstones included, and reports what it could not read', async () => {
    const result = await exportSnapshot(await seeded(), schema, 'p1');
    if (!result.ok) throw new Error(result.reason);
    const { snapshot } = result;
    expect(snapshot.project.id).toBe('p1');
    expect(ids(snapshot.records)).toEqual(['a1', 'b1', 'd1', 'd2', 'd3', 'p1']);
    expect(ids(snapshot.media)).toEqual(['m1', 'm2', 'm3']);
    expect(snapshot.userAttributes).toEqual({
      device: [{ id: 'torque', label: 'Torque', type: 'text' }],
    });
    expect(snapshot.classVersions['device']).toBe(CLASSES.get('device')?.version);
    expect(Object.keys(snapshot.classVersions)).toHaveLength(CLASSES.all.length);
    expect(snapshot.unreadable).toEqual([
      { id: 'bad', reason: expect.stringContaining('damaged envelope') as string },
      { id: 'device.userData[1]', reason: 'damaged custom field' },
    ]);
  });

  it('reads one Area and the media of its records', async () => {
    const result = await exportSnapshot(await seeded(), schema, 'p1', {
      kind: 'area',
      areaId: 'a1',
    });
    if (!result.ok) throw new Error(result.reason);
    expect(ids(result.snapshot.records)).toEqual(['a1', 'd1', 'd2', 'p1']);
    expect(ids(result.snapshot.media)).toEqual(['m1', 'm2']);
  });

  it('says when the project or the Area is not there', async () => {
    const db = await seeded();
    expect(await exportSnapshot(db, schema, 'p9')).toEqual({ ok: false, reason: 'no-project' });
    expect(await exportSnapshot(db, schema, 'p1', { kind: 'area', areaId: 'zz' })).toEqual({
      ok: false,
      reason: 'no-area',
    });
  });

  it('gives records at their class’s current version', async () => {
    const v1 = defineClass({ id: 'thing', label: 'Thing', version: 1, parts: [] });
    const v2 = { ...v1, version: 2 };
    const migrations = {
      thing: { 1: (data: Readonly<Record<string, unknown>>) => ({ ...data, moved: true }) },
    };
    const db = testDatabase();
    await db.records.bulkPut([stored('p1', 'thing', { name: 'Old' })]);
    const result = await exportSnapshot(
      db,
      { classes: createClassRegistry([v2]), migrations },
      'p1',
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.snapshot.records[0]).toMatchObject({ schemaVersion: 2, data: { moved: true } });
  });
});
