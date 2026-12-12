/**
 * Property tests of the merge rule (Phase 4 D1): merging is commutative, associative and
 * idempotent, so phones that exchange exports in any order end with the same data; a tombstone and
 * an edit resolve by stamp. Records are generated from the real class definitions: any class, its
 * real field paths (custom fields included), any JSON value, stamps from a few close times so
 * ties happen often. Ties go to a chooser that picks the same value whichever side it is on, as
 * the person importing would.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLASSES } from '../classes/class-registry.ts';
import type { MediaItem } from '../media/media-item.ts';
import { TOMBSTONE_PATH, type RecordEnvelope } from '../record-envelope.ts';
import { valueAtPath } from '../schema/conditions.ts';
import { walkFields } from '../schema/field-tree.ts';
import { recordValues } from '../schema/user-attributes.ts';
import { mergeMediaItem, mergeRecord, type ResolveTie } from './merge-records.ts';

const TIMES = [
  '2026-12-12T10:00:00.000Z',
  '2026-12-12T10:00:00.001Z',
  '2026-12-12T11:30:00.000Z',
  '2026-12-13T08:00:00.000Z',
];
const DEVICES = ['device-a', 'device-b', 'device-c'];
const CUSTOM_PATHS = ['userData.torque', 'userData.colour'];

/** A value as text; a missing value sorts first. */
// JSON.stringify gives undefined for undefined, though its type says string.
const asText = (value: unknown) => (JSON.stringify(value) as string | undefined) ?? '';

/** The same choice from either side: the value whose JSON sorts higher. */
const symmetric: ResolveTie = (tie) =>
  asText(tie.incoming) > asText(tie.local) ? 'incoming' : 'local';

/** Every field path a record of `classId` may hold, custom fields included. */
function pathsOf(classId: string): string[] {
  const paths: string[] = [...CUSTOM_PATHS];
  const definition = CLASSES.get(classId);
  if (definition !== undefined) {
    walkFields(definition.fields, (path, field) => {
      if (field.type !== 'group') paths.push(path);
    });
  }
  return paths;
}

/** Builds `data` and `userData` from `path → value`. */
function valuesFrom(entries: readonly (readonly [string, unknown])[]) {
  const data: Record<string, unknown> = {};
  const userData: Record<string, unknown> = {};
  for (const [path, value] of entries) {
    if (value === undefined) continue;
    const [head = '', ...rest] = path.split('.');
    if (head === 'userData') {
      userData[rest.join('.')] = value;
      continue;
    }
    let target = data;
    for (const key of [head, ...rest].slice(0, -1)) {
      const inner = target[key];
      const next =
        typeof inner === 'object' && inner !== null ? (inner as Record<string, unknown>) : {};
      target[key] = next;
      target = next;
    }
    target[[head, ...rest].at(-1) ?? head] = value;
  }
  return { data, userData };
}

/** One phone's copy of record `id` of `classId`: some fields set, each with a stamp. */
function copyOf(id: string, classId: string): fc.Arbitrary<RecordEnvelope> {
  const paths = pathsOf(classId);
  const field = fc.tuple(
    fc.constantFrom(...paths),
    fc.option(fc.jsonValue({ maxDepth: 2 }), { nil: undefined }),
    fc.constantFrom(...TIMES),
  );
  return fc
    .record({
      fields: fc.uniqueArray(field, { selector: ([path]) => path, maxLength: 6 }),
      deleted: fc.option(fc.tuple(fc.boolean(), fc.constantFrom(...TIMES)), { nil: undefined }),
      created: fc.constantFrom(...TIMES),
      updated: fc.constantFrom(...TIMES),
      device: fc.constantFrom(...DEVICES),
    })
    .map(({ fields, deleted, created, updated, device }) => ({
      id,
      projectId: 'p1',
      classId,
      schemaVersion: 1,
      ...valuesFrom(fields.map(([path, value]) => [path, value] as const)),
      createdAt: created,
      createdBy: `${device} user`,
      updatedAt: updated,
      updatedBy: `${device} user`,
      deviceId: device,
      stamps: {
        ...Object.fromEntries(fields.map(([path, , at]) => [path, at])),
        ...(deleted === undefined ? {} : { [TOMBSTONE_PATH]: deleted[1] }),
      },
      deleted: deleted?.[0] ?? false,
    }));
}

/** Several phones' copies of one record of any class. */
const copies = (count: number) =>
  fc
    .constantFrom(...CLASSES.all.map((definition) => definition.id))
    .chain((classId) => fc.array(copyOf('r1', classId), { minLength: count, maxLength: count }));

/** What a record reads as: every field's value, its stamps, its tombstone and envelope. */
function view(record: RecordEnvelope) {
  const values = recordValues(record);
  const paths = new Set([...pathsOf(record.classId), ...Object.keys(record.stamps)]);
  return {
    fields: Object.fromEntries(
      [...paths]
        .sort()
        .map((path) => [
          path,
          path === TOMBSTONE_PATH ? record.deleted : valueAtPath(values, path),
        ]),
    ),
    stamps: record.stamps,
    deleted: record.deleted,
    created: [record.createdAt, record.createdBy],
    updated: [record.updatedAt, record.updatedBy, record.deviceId],
  };
}

const merge = (a: RecordEnvelope, b: RecordEnvelope) => mergeRecord(a, b, symmetric).row;

describe('merge properties: records', () => {
  it('is commutative', () => {
    fc.assert(
      fc.property(copies(2), ([a, b]) => {
        if (a === undefined || b === undefined) return;
        expect(view(merge(a, b))).toEqual(view(merge(b, a)));
      }),
      { numRuns: 300 },
    );
  });

  it('is associative', () => {
    fc.assert(
      fc.property(copies(3), ([a, b, c]) => {
        if (a === undefined || b === undefined || c === undefined) return;
        expect(view(merge(merge(a, b), c))).toEqual(view(merge(a, merge(b, c))));
      }),
      { numRuns: 300 },
    );
  });

  it('is idempotent: merging a record with itself, or again, changes nothing', () => {
    fc.assert(
      fc.property(copies(2), ([a, b]) => {
        if (a === undefined || b === undefined) return;
        const self = mergeRecord(a, a, symmetric);
        expect(self.changes).toEqual([]);
        expect(self.ties).toEqual([]);
        expect(view(self.row)).toEqual(view(a));
        const once = merge(a, b);
        const again = mergeRecord(once, b, symmetric);
        expect(again.changes).toEqual([]);
        expect(view(again.row)).toEqual(view(once));
      }),
      { numRuns: 300 },
    );
  });

  it('ends the same whatever order the phones’ exports arrive in', () => {
    fc.assert(
      fc.property(
        copies(4).chain((list) =>
          fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: 4, maxLength: 4 })),
        ),
        ([inOrder, shuffled]) => {
          const fold = (list: RecordEnvelope[]) =>
            list.slice(1).reduce(merge, list[0] as RecordEnvelope);
          expect(view(fold(shuffled))).toEqual(view(fold(inOrder)));
        },
      ),
      { numRuns: 200 },
    );
  });

  it('resolves a tombstone against an edit by the tombstone’s stamp', () => {
    fc.assert(
      fc.property(copies(2), ([a, b]) => {
        if (a === undefined || b === undefined) return;
        const mine = a.stamps[TOMBSTONE_PATH];
        const theirs = b.stamps[TOMBSTONE_PATH];
        if (mine === theirs) return;
        const newest = theirs === undefined || (mine !== undefined && mine > theirs) ? a : b;
        expect(merge(a, b).deleted).toBe(newest.deleted);
      }),
      { numRuns: 300 },
    );
  });
});

/** One phone's copy of media item m1: caption and tombstone, each maybe stamped. */
const mediaCopy: fc.Arbitrary<MediaItem> = fc
  .record({
    caption: fc.option(fc.tuple(fc.string({ maxLength: 4 }), fc.constantFrom(...TIMES)), {
      nil: undefined,
    }),
    deleted: fc.option(fc.tuple(fc.boolean(), fc.constantFrom(...TIMES)), { nil: undefined }),
    updated: fc.constantFrom(...TIMES),
    device: fc.constantFrom(...DEVICES),
  })
  .map(({ caption, deleted, updated, device }) => ({
    id: 'm1',
    projectId: 'p1',
    recordId: 'r1',
    slotPath: 'deviceFront',
    kind: 'image',
    mime: 'image/jpeg',
    fileName: 'IMG.jpg',
    bytes: 10,
    capturedAt: TIMES[0] as string,
    capturedBy: 'Ann',
    caption: caption?.[0] ?? '',
    blobKey: 'b1',
    createdAt: TIMES[0] as string,
    updatedAt: updated,
    updatedBy: `${device} user`,
    deviceId: device,
    stamps: {
      ...(caption === undefined ? {} : { caption: caption[1] }),
      ...(deleted === undefined ? {} : { deleted: deleted[1] }),
    },
    deleted: deleted?.[0] ?? false,
  }));

describe('merge properties: media items', () => {
  const mergeItem = (a: MediaItem, b: MediaItem) => mergeMediaItem(a, b, symmetric).row;

  it('is commutative, associative and idempotent', () => {
    fc.assert(
      fc.property(mediaCopy, mediaCopy, mediaCopy, (a, b, c) => {
        expect(mergeItem(a, b)).toEqual(mergeItem(b, a));
        expect(mergeItem(mergeItem(a, b), c)).toEqual(mergeItem(a, mergeItem(b, c)));
        expect(mergeItem(a, a)).toEqual(a);
      }),
      { numRuns: 300 },
    );
  });
});
