import { describe, expect, it } from 'vitest';
import type { MediaItem } from '../media/media-item.ts';
import type { RecordEnvelope } from '../record-envelope.ts';
import { mergeMediaItem, mergeRecord, type MergeTie, type ResolveTie } from './merge-records.ts';

const T1 = '2026-12-12T10:00:00.000Z';
const T2 = '2026-12-12T11:00:00.000Z';
const T3 = '2026-12-12T12:00:00.000Z';

function record(overrides: Partial<RecordEnvelope> = {}): RecordEnvelope {
  return {
    id: 'r1',
    projectId: 'p1',
    classId: 'device',
    schemaVersion: 1,
    data: {},
    userData: {},
    createdAt: T1,
    createdBy: 'Ann',
    updatedAt: T1,
    updatedBy: 'Ann',
    deviceId: 'device-a',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

const keepLocal: ResolveTie = () => 'local';
const takeIncoming: ResolveTie = () => 'incoming';

describe('mergeRecord', () => {
  it('takes a record that is new here as it is', () => {
    const incoming = record({ data: { name: 'VFD' } });
    expect(mergeRecord(undefined, incoming, keepLocal)).toEqual({
      row: incoming,
      changes: [],
      ties: [],
    });
  });

  it('keeps the newer value of each field, nested and custom fields included', () => {
    const local = record({
      data: { name: 'Old', input: { voltage: { value: 480 }, phase: 'three' } },
      userData: { torque: 'Five' },
      stamps: { name: T1, 'input.voltage': T3, 'input.phase': T1, 'userData.torque': T1 },
    });
    const incoming = record({
      data: { name: 'New', input: { voltage: { value: 240 } }, notes: 'Added' },
      userData: { torque: 'Six' },
      updatedAt: T2,
      updatedBy: 'Bo',
      deviceId: 'device-b',
      stamps: {
        name: T2,
        'input.voltage': T2,
        'input.phase': T2,
        notes: T2,
        'userData.torque': T2,
      },
    });
    const merged = mergeRecord(local, incoming, keepLocal);
    expect(merged.row).toEqual({
      ...local,
      data: { name: 'New', input: { voltage: { value: 480 } }, notes: 'Added' },
      userData: { torque: 'Six' },
      updatedAt: T2,
      updatedBy: 'Bo',
      deviceId: 'device-b',
      stamps: {
        name: T2,
        'input.voltage': T3,
        'input.phase': T2,
        notes: T2,
        'userData.torque': T2,
      },
    });
    expect(merged.changes).toEqual([
      { path: 'input.phase', before: 'three', after: undefined },
      { path: 'name', before: 'Old', after: 'New' },
      { path: 'notes', before: undefined, after: 'Added' },
      { path: 'userData.torque', before: 'Five', after: 'Six' },
    ]);
    expect(merged.ties).toEqual([]);
  });

  it('merges the tombstone like a field, both ways', () => {
    const live = record({ data: { name: 'VFD' }, stamps: { name: T1 } });
    const deleted = record({
      deleted: true,
      stamps: { name: T1, deleted: T2 },
      data: { name: 'VFD' },
    });
    expect(mergeRecord(live, deleted, keepLocal)).toMatchObject({
      row: { deleted: true },
      changes: [{ path: 'deleted', before: false, after: true }],
    });
    const restored = record({ data: { name: 'VFD' }, stamps: { name: T1, deleted: T3 } });
    expect(mergeRecord(deleted, restored, keepLocal).row.deleted).toBe(false);
    expect(mergeRecord(restored, deleted, keepLocal).row.deleted).toBe(false);
  });

  it('reports a tie and lets the chooser decide; equal values are no tie', () => {
    const local = record({ data: { name: 'A', panel: ['x'] }, stamps: { name: T2, panel: T2 } });
    const incoming = record({ data: { name: 'B', panel: ['x'] }, stamps: { name: T2, panel: T2 } });
    const asked: MergeTie[] = [];
    const kept = mergeRecord(local, incoming, (tie) => {
      asked.push(tie);
      return 'local';
    });
    expect(asked).toEqual([{ id: 'r1', path: 'name', stamp: T2, local: 'A', incoming: 'B' }]);
    expect(kept.ties).toEqual(asked);
    expect(kept.row.data['name']).toBe('A');
    expect(kept.changes).toEqual([]);
    expect(mergeRecord(local, incoming, takeIncoming).row.data['name']).toBe('B');
  });

  it('keeps fields only this phone stamped, and the earliest creation', () => {
    const local = record({ data: { name: 'Mine' }, stamps: { name: T2 }, createdAt: T2 });
    const incoming = record({ createdAt: T1, createdBy: 'Bo', stamps: {} });
    const merged = mergeRecord(local, incoming, keepLocal);
    expect(merged.row).toMatchObject({ data: { name: 'Mine' }, createdAt: T1, createdBy: 'Bo' });
    const sameTime = mergeRecord(
      record(),
      record({ deviceId: 'device-z', updatedBy: 'Zed' }),
      keepLocal,
    );
    expect(sameTime.row).toMatchObject({ deviceId: 'device-z', updatedBy: 'Zed' });
  });

  it('drops custom values when the winner cleared them all', () => {
    const local = record({ userData: { torque: 'Five' }, stamps: { 'userData.torque': T1 } });
    const incoming = record({ stamps: { 'userData.torque': T2 } });
    expect(mergeRecord(local, incoming, keepLocal).row.userData).toEqual({});
  });
});

function item(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: 'm1',
    projectId: 'p1',
    recordId: 'r1',
    slotPath: 'deviceFront',
    kind: 'image',
    mime: 'image/jpeg',
    fileName: 'IMG.jpg',
    bytes: 10,
    capturedAt: T1,
    capturedBy: 'Ann',
    caption: '',
    blobKey: 'b1',
    createdAt: T1,
    updatedAt: T1,
    updatedBy: 'Ann',
    deviceId: 'device-a',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

describe('mergeMediaItem', () => {
  it('takes a new item, and merges caption and tombstone by stamp', () => {
    expect(mergeMediaItem(undefined, item(), keepLocal).row).toEqual(item());
    const local = item({ caption: 'Front', stamps: { caption: T3 } });
    const incoming = item({
      caption: 'Back',
      deleted: true,
      fileName: 'renamed.jpg',
      updatedAt: T2,
      deviceId: 'device-b',
      stamps: { caption: T2, deleted: T2, fileName: T3 },
    });
    const merged = mergeMediaItem(local, incoming, keepLocal);
    expect(merged.row).toEqual({
      ...local,
      deleted: true,
      updatedAt: T2,
      deviceId: 'device-b',
      stamps: { caption: T3, deleted: T2 },
    });
    expect(merged.changes).toEqual([{ path: 'deleted', before: false, after: true }]);
  });

  it('reports a caption tie', () => {
    const local = item({ caption: 'A', stamps: { caption: T2 } });
    const incoming = item({ caption: 'B', stamps: { caption: T2 } });
    const merged = mergeMediaItem(local, incoming, takeIncoming);
    expect(merged.ties).toHaveLength(1);
    expect(merged.row.caption).toBe('B');
  });
});
