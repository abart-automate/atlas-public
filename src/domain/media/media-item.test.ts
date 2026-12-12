import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../fields/field-definition.ts';
import { deviceClass } from '../classes/device-classes.ts';
import {
  mediaItemIssues,
  mediaItemSchema,
  mediaSizeWarnings,
  type MediaItem,
} from './media-item.ts';

const valid: MediaItem = {
  id: '0193a5b2-7c00-7000-8000-000000000010',
  projectId: '0193a5b2-7c00-7000-8000-000000000002',
  recordId: '0193a5b2-7c00-7000-8000-000000000003',
  slotPath: 'partNumberPhoto',
  kind: 'image',
  mime: 'image/heic',
  fileName: 'IMG_0042.HEIC',
  bytes: 3_204_551,
  width: 4032,
  height: 3024,
  orientation: 6,
  capturedAt: '2026-12-11T09:14:03+01:00',
  capturedBy: 'Sam Tech',
  caption: '',
  blobKey: 'blob-1',
  thumbKey: 'thumb-1',
  createdAt: '2026-12-11T08:14:05.000Z',
  updatedAt: '2026-12-11T08:14:05.000Z',
  updatedBy: 'Sam Tech',
  deviceId: 'device-1',
  stamps: {},
  deleted: false,
};

describe('mediaItemSchema', () => {
  it('accepts a valid item unchanged, with and without the optional facts', () => {
    expect(mediaItemSchema.parse(valid)).toEqual(valid);
    const audio: Partial<MediaItem> = { ...valid, kind: 'audio', mime: 'audio/mp4' };
    delete audio.width;
    delete audio.height;
    delete audio.orientation;
    delete audio.thumbKey;
    expect(mediaItemSchema.safeParse({ ...audio, durationSec: 12.5 }).success).toBe(true);
  });

  it('rejects unknown keys instead of dropping them', () => {
    expect(mediaItemSchema.safeParse({ ...valid, gps: [51.5, -0.1] }).success).toBe(false);
  });

  it.each([
    ['an empty blob key', { blobKey: '' }],
    ['an unknown kind', { kind: 'document' }],
    ['a negative size', { bytes: -1 }],
    ['a fractional size', { bytes: 1.5 }],
    ['a zero width', { width: 0 }],
    ['an orientation past 8', { orientation: 9 }],
    ['a negative duration', { durationSec: -1 }],
    ['a capture time that is not ISO', { capturedAt: '2026:12:11 09:14:03' }],
    ['a stamp that is not a time', { stamps: { caption: 'now' } }],
    ['an explicit undefined optional', { width: undefined }],
  ])('rejects %s', (_name, change) => {
    expect(mediaItemSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });

  it('accepts any well-formed size, pixel size and duration', () => {
    fc.assert(
      fc.property(
        fc.nat(),
        fc.integer({ min: 1, max: 20_000 }),
        fc.double({ min: 0, max: 36_000, noNaN: true }),
        (bytes, side, durationSec) => {
          const item = { ...valid, bytes, width: side, height: side, durationSec };
          expect(mediaItemSchema.safeParse(item).success).toBe(true);
        },
      ),
    );
  });
});

describe('mediaItemIssues', () => {
  const photosOnly: FieldDefinition[] = [
    { id: 'name', type: 'text', label: 'Name', required: false, hidden: false },
    {
      id: 'shots',
      type: 'mediaSlot',
      label: 'Shots',
      accepts: ['image'],
      required: false,
      hidden: false,
    },
  ];

  it('accepts a type the slot takes, in every class media slot', () => {
    expect(mediaItemIssues(deviceClass.fields, valid)).toEqual([]);
    expect(
      mediaItemIssues(deviceClass.fields, {
        slotPath: 'otherMedia',
        kind: 'video',
        mime: 'video/quicktime',
      }),
    ).toEqual([]);
  });

  it('refuses a path that is not a media slot', () => {
    expect(mediaItemIssues(photosOnly, { ...valid, slotPath: 'name' })).toEqual([
      { path: 'name', message: 'Not a media slot' },
    ]);
    expect(mediaItemIssues(photosOnly, { ...valid, slotPath: 'missing' })).toHaveLength(1);
  });

  it('refuses a kind the slot does not accept', () => {
    expect(
      mediaItemIssues(photosOnly, { slotPath: 'shots', kind: 'audio', mime: 'audio/webm' }),
    ).toEqual([{ path: 'shots', message: 'This slot does not accept audio' }]);
  });

  it('refuses a kind that does not match the MIME type', () => {
    expect(
      mediaItemIssues(photosOnly, { slotPath: 'shots', kind: 'image', mime: 'application/pdf' }),
    ).toEqual([
      { path: 'shots', message: 'Kind image does not match the file type application/pdf' },
    ]);
  });
});

describe('mediaSizeWarnings', () => {
  const video = { slotPath: 'otherMedia', kind: 'video' as const };
  it('warns past 50 MB and more strongly past 100 MB, for video only', () => {
    expect(mediaSizeWarnings({ ...video, bytes: 50_000_000 })).toEqual([]);
    expect(mediaSizeWarnings({ ...video, bytes: 50_000_001 })).toEqual([
      { path: 'otherMedia', message: 'Video is over 50 MB' },
    ]);
    expect(mediaSizeWarnings({ ...video, bytes: 100_000_001 })[0]?.message).toContain('100 MB');
    expect(mediaSizeWarnings({ ...video, kind: 'image', bytes: 900_000_000 })).toEqual([]);
  });
});
