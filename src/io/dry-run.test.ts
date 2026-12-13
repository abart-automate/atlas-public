import { describe, expect, it } from 'vitest';
import {
  CLASSES,
  MIGRATIONS,
  type MediaItem,
  type RecordEnvelope,
  type UserAttribute,
} from '../domain/index.ts';
import { testDatabase } from '../persistence/__fixtures__/test-database.ts';
import type { AtlasDatabase } from '../persistence/database.ts';
import {
  sampleItem,
  sampleRecord,
  sampleSnapshot,
  SAMPLE_BLOBS,
} from './__fixtures__/sample-export.ts';
import { dryRun, tieKey } from './dry-run.ts';
import type { ExportData, Manifest } from './format/export-format.ts';

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const T1 = '2026-12-12T10:00:00.000Z';
const T2 = '2026-12-12T11:00:00.000Z';

const manifest = { project: { id: 'p1', name: 'Plant' } } as Manifest;

function importOf(
  records: RecordEnvelope[],
  media: MediaItem[] = [],
  userAttributes: Readonly<Record<string, readonly UserAttribute[]>> = {},
  blobs: ReadonlyMap<string, Blob> = new Map(),
) {
  const attributes: ExportData['userAttributes'] = Object.fromEntries(
    Object.entries(userAttributes).map(([classId, list]) => [classId, [...list]]),
  );
  return { manifest, data: { records, media, userAttributes: attributes }, blobs };
}

async function phone(
  records: RecordEnvelope[] = [],
  media: MediaItem[] = [],
): Promise<AtlasDatabase> {
  const db = testDatabase();
  await db.records.bulkPut(records);
  await db.media.bulkPut(media);
  return db;
}

const device = (data: Record<string, unknown>, overrides: Partial<RecordEnvelope> = {}) =>
  sampleRecord('d1', 'device', data, { stamps: { name: T1 }, ...overrides });

describe('dryRun', () => {
  it('lists everything as new on an empty phone, with the media it adds', async () => {
    const snapshot = sampleSnapshot();
    const run = await dryRun(
      await phone(),
      schema,
      importOf([...snapshot.records], [...snapshot.media], snapshot.userAttributes, SAMPLE_BLOBS),
    );
    expect(run.records.map((diff) => [diff.id, diff.kind, diff.classLabel, diff.name])).toEqual([
      ['p1', 'new', 'Project', 'Plant'],
      ['d1', 'new', 'Device', 'VFD'],
    ]);
    expect(run.media).toEqual({ added: 3, addedBytes: 17_000, notIncluded: 0, changed: 0 });
    expect(run.writes.blobs).toHaveLength(6);
    expect(run.writes.media).toHaveLength(4);
    expect(run.attributeChanges).toEqual([
      { classId: 'device', attributeId: 'torque', change: 'added' },
    ]);
    expect(run.ready).toBe(true);
  });

  it('lists changed fields with their labels, and counts unchanged records', async () => {
    const db = await phone([
      device({ name: 'VFD', notes: 'Same' }, { stamps: { name: T1, notes: T1 } }),
    ]);
    const changed = device({ name: 'VFD 2', notes: 'Same' }, { stamps: { name: T2, notes: T1 } });
    const run = await dryRun(db, schema, importOf([changed]));
    expect(run.records).toEqual([
      {
        id: 'd1',
        classId: 'device',
        classLabel: 'Device',
        name: 'VFD 2',
        kind: 'changed',
        fields: [{ path: 'name', label: 'Name', before: 'VFD', after: 'VFD 2' }],
      },
    ]);
    const same = await dryRun(
      db,
      schema,
      importOf([device({ name: 'VFD', notes: 'Same' }, { stamps: { name: T1, notes: T1 } })]),
    );
    expect(same.records).toEqual([]);
    expect(same.unchanged).toBe(1);
    expect(same.writes.records).toEqual([]);
  });

  it('tells deletes from restores, and keeps unseen tombstones without listing them', async () => {
    const db = await phone([
      device({ name: 'VFD' }),
      sampleRecord('d2', 'device', { name: 'Old' }, { deleted: true, stamps: { deleted: T1 } }),
    ]);
    const run = await dryRun(
      db,
      schema,
      importOf([
        device({ name: 'VFD' }, { deleted: true, stamps: { name: T1, deleted: T2 } }),
        sampleRecord('d2', 'device', { name: 'Old' }, { stamps: { deleted: T2 } }),
        sampleRecord('d3', 'device', { name: 'Never here' }, { deleted: true }),
      ]),
    );
    expect(run.records.map((diff) => [diff.id, diff.kind, diff.fields[0]?.label])).toEqual([
      ['d1', 'deleted', 'Deleted'],
      ['d2', 'restored', 'Deleted'],
    ]);
    expect(run.tombstonesAdded).toBe(1);
    expect(run.writes.records.map((record) => record.id)).toEqual(['d1', 'd2', 'd3']);
  });

  it('waits for a choice on each tie, then merges as chosen', async () => {
    const db = await phone([device({ name: 'Mine' }, { stamps: { name: T2 } })]);
    const theirs = importOf([device({ name: 'Theirs' }, { stamps: { name: T2 } })]);
    const waiting = await dryRun(db, schema, theirs);
    expect(waiting.ties).toEqual([
      {
        key: 'd1|name',
        kind: 'record',
        id: 'd1',
        name: 'Mine',
        path: 'name',
        label: 'Name',
        local: 'Mine',
        incoming: 'Theirs',
      },
    ]);
    expect(waiting).toMatchObject({ undecided: 1, ready: false });
    const chosen = await dryRun(
      db,
      schema,
      theirs,
      new Map([[tieKey({ id: 'd1', path: 'name' }), 'incoming']]),
    );
    expect(chosen).toMatchObject({ undecided: 0, ready: true });
    expect(chosen.ties[0]?.choice).toBe('incoming');
    expect(chosen.writes.records[0]?.data['name']).toBe('Theirs');
  });

  it('counts media changes and media whose bytes did not come', async () => {
    const db = await phone([device({ name: 'VFD' })], [sampleItem('m1', { caption: '' })]);
    const run = await dryRun(
      db,
      schema,
      importOf(
        [device({ name: 'VFD' })],
        [
          sampleItem('m1', { caption: 'Front', stamps: { caption: T2 } }),
          sampleItem('m2'),
          sampleItem('m3', { deleted: true }),
        ],
      ),
    );
    expect(run.media).toEqual({ added: 0, addedBytes: 0, notIncluded: 1, changed: 1 });
    expect(run.writes.media.map((item) => item.id)).toEqual(['m1', 'm2', 'm3']);
    const caption = await dryRun(
      await phone([], [sampleItem('m1', { caption: 'A', stamps: { caption: T2 } })]),
      schema,
      importOf([], [sampleItem('m1', { caption: 'B', stamps: { caption: T2 } })]),
    );
    expect(caption.ties.map((tie) => [tie.kind, tie.label, tie.name])).toEqual([
      ['media', 'caption', 'IMG_m1.HEIC'],
    ]);
  });

  it('adds the bytes of media this phone has without them, and never re-adds stored files', async () => {
    const big = sampleItem('big');
    const db = await phone([device({ name: 'VFD' })], [big, sampleItem('small')]);
    await db.blobs.put({ key: 'blob-small', blob: new Blob(['here']) });
    const run = await dryRun(
      db,
      schema,
      importOf([device({ name: 'VFD' })], [big, sampleItem('small')], {}, SAMPLE_BLOBS),
    );
    // big came from a JSON import: its original and thumbnail arrive now. small's original is
    // stored already; only its thumbnail is missing.
    expect(run.media).toEqual({ added: 1, addedBytes: 4000, notIncluded: 0, changed: 0 });
    expect(run.writes.blobs.map(([key]) => key)).toEqual(['blob-big', 'thumb-big', 'thumb-small']);
    expect(run.writes.media).toEqual([]);
    const gone = await dryRun(
      await phone([device({ name: 'VFD' })], [{ ...big, deleted: true }]),
      schema,
      importOf([device({ name: 'VFD' })], [big], {}, SAMPLE_BLOBS),
    );
    expect(gone.writes.blobs).toEqual([]);
  });

  it('blocks on rows that clash, custom field conflicts and validation errors; warnings pass', async () => {
    const db = await phone([
      sampleRecord('x1', 'device', { name: 'Elsewhere' }, { projectId: 'p2' }),
      sampleRecord('bad', 'device', { name: 'Broken' }, { createdAt: 'never' }),
    ]);
    await db.media.put(sampleItem('m9', { projectId: 'p2' }));
    await db.userAttributes.put({
      classId: 'device',
      attributes: [{ id: 'torque', label: 'Torque', type: 'text' }],
    });
    const run = await dryRun(
      db,
      schema,
      importOf(
        [
          sampleRecord('x1', 'device', { name: 'Mine' }),
          sampleRecord('bad', 'device', { name: 'Broken' }),
          sampleRecord('d5', 'device', { name: 42 }),
        ],
        [sampleItem('m9')],
        { device: [{ id: 'torque', label: 'Torque', type: 'number' }] },
      ),
    );
    expect(run.problems).toEqual([
      expect.stringMatching(/^Record bad cannot be read: .*\(on this phone\)$/) as string,
      'Record x1 is a different record here (device in another project or class)',
      'Media item m9 belongs to another project here',
    ]);
    expect(run.attributeConflicts).toHaveLength(1);
    expect(run.errors.map((issue) => [issue.recordId, issue.label])).toEqual([['d5', 'Name']]);
    expect(run.ready).toBe(false);
  });
});
