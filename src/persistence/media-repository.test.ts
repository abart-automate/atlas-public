import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass, type ClassDefinition } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import type { MediaInput } from './media-repository.ts';
import { RecordRepository } from './record-repository.ts';

/** A class with a required photo-only slot (one photo needed) and an any-media slot. */
const camera: ClassDefinition = defineClass({
  id: 'camera',
  label: 'Camera',
  version: 1,
  parts: [
    { id: 'name', type: 'text', label: 'Name', required: true, hidden: false },
    {
      id: 'front',
      type: 'mediaSlot',
      label: 'Front',
      accepts: ['image'],
      required: true,
      hidden: false,
      minCount: 1,
    },
    {
      id: 'otherMedia',
      type: 'mediaSlot',
      label: 'Other media',
      accepts: ['image', 'video', 'audio'],
      required: false,
      hidden: false,
    },
  ],
});

async function setup(): Promise<{ db: AtlasDatabase; repository: RecordRepository; id: string }> {
  const db = testDatabase();
  let n = 0;
  const repository = new RecordRepository({
    db,
    session: testSession({
      now: () => `2026-12-11T10:00:${String(n).padStart(2, '0')}.000Z`,
      newId: () => `id-${String(++n)}`,
    }),
    classes: createClassRegistry([camera]),
    migrations: {},
  });
  const draft = repository.newDraft('p1', 'camera');
  const saved = await repository.save({ ...draft, data: { ...draft.data, name: 'Cam 1' } });
  if (!saved.ok) throw new Error('save');
  return { db, repository, id: draft.id };
}

function photo(bytes: number[], extra: Partial<MediaInput> = {}): MediaInput {
  return {
    file: new Blob([Uint8Array.from(bytes)], { type: 'image/jpeg' }),
    fileName: 'IMG_0001.JPG',
    thumbnail: new Blob([Uint8Array.of(9, 9)], { type: 'image/jpeg' }),
    width: 4032,
    height: 3024,
    orientation: 6,
    ...extra,
  };
}

async function bytesOf(blob: Blob | undefined): Promise<number[]> {
  if (blob === undefined) return [];
  return [...new Uint8Array(await blob.arrayBuffer())];
}

describe('MediaRepository.add', () => {
  it('stores the original byte for byte, its thumbnail, the item and the slot entry at once', async () => {
    const { db, repository, id } = await setup();
    const result = await repository.media.add(id, 'front', photo([1, 2, 3, 4]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { item } = result;
    expect(item).toMatchObject({
      projectId: 'p1',
      recordId: id,
      slotPath: 'front',
      kind: 'image',
      mime: 'image/jpeg',
      fileName: 'IMG_0001.JPG',
      bytes: 4,
      width: 4032,
      height: 3024,
      orientation: 6,
      capturedBy: 'Tester',
      caption: '',
      deviceId: 'device-1',
      deleted: false,
    });
    expect(item.durationSec).toBeUndefined();
    expect('durationSec' in item).toBe(false);
    expect(await repository.media.get(item.id)).toEqual(item);
    expect(await bytesOf(await repository.media.blob(item.blobKey))).toEqual([1, 2, 3, 4]);
    expect(await bytesOf(await repository.media.blob(item.thumbKey ?? ''))).toEqual([9, 9]);
    expect(result.record.data['front']).toEqual([item.id]);
    expect((await repository.get(id))?.data['front']).toEqual([item.id]);
    expect(await db.blobs.count()).toBe(2);
  });

  it('counts toward completion in the same write', async () => {
    const { db, repository, id } = await setup();
    const before = await db.summaries.get(id);
    await repository.media.add(id, 'front', photo([1]));
    const after = await db.summaries.get(id);
    expect(after?.completion.done).toBe((before?.completion.done ?? 0) + 1);
    expect(after?.completion.total).toBe(before?.completion.total);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('appends in order, and lists only live items', async () => {
    const { repository, id } = await setup();
    const names = ['a.jpg', 'b.jpg', 'c.jpg'];
    for (const fileName of names) await repository.media.add(id, 'front', photo([1], { fileName }));
    expect((await repository.media.inSlot(id, 'front')).map((m) => m.fileName)).toEqual(names);
    await repository.undo('p1');
    expect((await repository.media.inSlot(id, 'front')).map((m) => m.fileName)).toEqual([
      'a.jpg',
      'b.jpg',
    ]);
    expect(await repository.media.inSlot('missing', 'front')).toEqual([]);
  });

  it('keeps the EXIF capture time when given, else uses the save time', async () => {
    const { repository, id } = await setup();
    const taken = await repository.media.add(
      id,
      'front',
      photo([1], { capturedAt: '2026-12-10T08:30:00+01:00' }),
    );
    const now = await repository.media.add(id, 'front', photo([2]));
    expect(taken.ok && taken.item.capturedAt).toBe('2026-12-10T08:30:00+01:00');
    expect(now.ok && now.item.capturedAt).toBe(now.ok && now.item.createdAt);
  });

  it('takes video and audio in a slot that accepts them; audio may have no thumbnail', async () => {
    const { repository, id } = await setup();
    const clip = await repository.media.add(id, 'otherMedia', {
      file: new Blob([Uint8Array.of(5)], { type: 'audio/mp4' }),
      fileName: 'memo.m4a',
      durationSec: 12.5,
    });
    expect(clip.ok).toBe(true);
    if (!clip.ok) return;
    expect(clip.item).toMatchObject({ kind: 'audio', durationSec: 12.5 });
    expect('thumbKey' in clip.item).toBe(false);
  });

  it('uses an explicit MIME type over the file’s own', async () => {
    const { repository, id } = await setup();
    const result = await repository.media.add(id, 'otherMedia', {
      file: new Blob([Uint8Array.of(1)]),
      fileName: 'IMG_0002.HEIC',
      mime: 'image/heic',
    });
    expect(result.ok && result.item.mime).toBe('image/heic');
  });

  it.each([
    ['a kind the slot does not accept', 'front', 'video/mp4', 'This slot does not accept video'],
    [
      'a file that is not media',
      'otherMedia',
      'application/pdf',
      'Not a photo, video or audio file (application/pdf)',
    ],
  ])('refuses %s and writes nothing', async (_name, slot, type, message) => {
    const { db, repository, id } = await setup();
    const history = await db.history.count();
    const result = await repository.media.add(id, slot, {
      file: new Blob([Uint8Array.of(1)], { type }),
      fileName: 'x',
    });
    expect(result).toEqual({ ok: false, errors: [{ path: slot, message }], warnings: [] });
    expect(await db.media.count()).toBe(0);
    expect(await db.blobs.count()).toBe(0);
    expect(await db.history.count()).toBe(history);
    expect((await repository.get(id))?.data['front'] ?? []).toEqual([]);
  });

  it('refuses facts the item schema rejects', async () => {
    const { db, repository, id } = await setup();
    const result = await repository.media.add(id, 'front', photo([1], { orientation: 12 }));
    expect(result.ok).toBe(false);
    expect(await db.media.count()).toBe(0);
  });

  it('refuses a path that is not a field, and a deleted record', async () => {
    const { repository, id } = await setup();
    await expect(repository.media.add(id, 'nowhere', photo([1]))).rejects.toThrow('not a field');
    await repository.delete(id);
    await expect(repository.media.add(id, 'front', photo([1]))).rejects.toThrow('deleted');
  });
});

describe('undo and redo of an add', () => {
  it('undo unlists and tombstones the item, keeping its blobs; redo restores both', async () => {
    const { db, repository, id } = await setup();
    const result = await repository.media.add(id, 'front', photo([7, 7]));
    if (!result.ok) throw new Error('add');
    const { item } = result;

    expect((await repository.undo('p1')).map((r) => r.id)).toEqual([id]);
    expect((await repository.get(id))?.data['front'] ?? []).toEqual([]);
    const undone = await repository.media.get(item.id);
    expect(undone?.deleted).toBe(true);
    expect(undone?.stamps['deleted']).toBeDefined();
    expect(await bytesOf(await repository.media.blob(item.blobKey))).toEqual([7, 7]);
    expect(await db.blobs.count()).toBe(2);

    await repository.redo('p1');
    expect((await repository.get(id))?.data['front']).toEqual([item.id]);
    expect((await repository.media.get(item.id))?.deleted).toBe(false);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('records the item change in the same history step as the slot change', async () => {
    const { db, repository, id } = await setup();
    const result = await repository.media.add(id, 'front', photo([1]));
    if (!result.ok) throw new Error('add');
    const rows = await db.history.toArray();
    const last = rows.at(-1);
    const step = rows.filter((row) => row.step === last?.step);
    expect(step.map((row) => [row.store ?? 'records', row.recordId, row.fieldPath])).toEqual([
      ['media', result.item.id, 'deleted'],
      ['records', id, 'front'],
    ]);
  });
});

/** A record with three photos in `front`, added in order a, b, c. */
async function withThree() {
  const context = await setup();
  const ids: string[] = [];
  for (const fileName of ['a.jpg', 'b.jpg', 'c.jpg']) {
    const added = await context.repository.media.add(context.id, 'front', photo([1], { fileName }));
    if (!added.ok) throw new Error('add');
    ids.push(added.item.id);
  }
  const names = async () =>
    (await context.repository.media.inSlot(context.id, 'front')).map((m) => m.fileName);
  return { ...context, ids, names };
}

describe('remove, move and caption', () => {
  it('remove unlists and tombstones the item, keeping its blob; undo brings it back', async () => {
    const { db, repository, ids, names } = await withThree();
    const [, b = ''] = ids;
    const removed = await repository.media.remove(b);
    expect(removed.ok).toBe(true);
    expect(await names()).toEqual(['a.jpg', 'c.jpg']);
    const item = await repository.media.get(b);
    expect(item?.deleted).toBe(true);
    expect(item?.stamps['deleted']).toBeDefined();
    expect(await db.blobs.count()).toBe(6);
    await expect(repository.media.remove(b)).rejects.toThrow('removed');
    await expect(repository.media.remove('nope')).rejects.toThrow('No media item');

    await repository.undo('p1');
    expect(await names()).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect((await repository.media.get(b))?.deleted).toBe(false);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('remove of the last required photo lowers completion', async () => {
    const { db, repository, id } = await setup();
    const added = await repository.media.add(id, 'front', photo([1]));
    if (!added.ok) throw new Error('add');
    const full = (await db.summaries.get(id))?.completion.done ?? 0;
    await repository.media.remove(added.item.id);
    expect((await db.summaries.get(id))?.completion.done).toBe(full - 1);
  });

  it('move reorders the slot as one undoable step', async () => {
    const { repository, ids, names } = await withThree();
    const [a = '', , c = ''] = ids;
    await repository.media.move(c, 0);
    expect(await names()).toEqual(['c.jpg', 'a.jpg', 'b.jpg']);
    await repository.media.move(a, 99);
    expect(await names()).toEqual(['c.jpg', 'b.jpg', 'a.jpg']);
    await repository.undo('p1');
    expect(await names()).toEqual(['c.jpg', 'a.jpg', 'b.jpg']);
    const same = await repository.media.move(c, 0);
    expect(same.ok).toBe(true);
  });

  it('caption is stamped, undoable on its own, and reports the record it belongs to', async () => {
    const { db, repository, id, ids } = await withThree();
    const [a = ''] = ids;
    const history = await db.history.count();
    const captioned = await repository.media.caption(a, 'Left door, inside');
    expect(captioned.caption).toBe('Left door, inside');
    expect(captioned.stamps['caption']).toBeDefined();
    expect((await repository.media.get(a))?.caption).toBe('Left door, inside');
    expect(await db.history.count()).toBe(history + 1);

    const unchanged = await repository.media.caption(a, 'Left door, inside');
    expect(unchanged.caption).toBe('Left door, inside');
    expect(await db.history.count()).toBe(history + 1);

    expect((await repository.undo('p1')).map((r) => r.id)).toEqual([id]);
    expect((await repository.media.get(a))?.caption).toBe('');
    await repository.redo('p1');
    expect((await repository.media.get(a))?.caption).toBe('Left door, inside');
  });

  it('warns about large videos after saving them', async () => {
    const { repository, id } = await setup();
    const big = new Blob([new Uint8Array(50_000_001)], { type: 'video/mp4' });
    const result = await repository.media.add(id, 'otherMedia', {
      file: big,
      fileName: 'walk.mp4',
    });
    expect(result.ok && result.warnings).toEqual([
      { path: 'otherMedia', message: 'Video is over 50 MB' },
    ]);
  });
});

describe('summary thumbnail', () => {
  it('follows the first image with a thumbnail through adds, removes, moves and undo', async () => {
    const { db, repository, id, ids } = await withThree();
    const thumb = async () => (await db.summaries.get(id))?.thumbKey;
    const items = await Promise.all(ids.map((m) => repository.media.get(m)));
    const [a, b, c] = items.map((item) => item?.thumbKey);
    expect(await thumb()).toBe(a);
    await repository.media.move(ids[2] ?? '', 0);
    expect(await thumb()).toBe(c);
    await repository.media.remove(ids[2] ?? '');
    expect(await thumb()).toBe(a);
    await repository.media.remove(ids[0] ?? '');
    expect(await thumb()).toBe(b);
    await repository.undo('p1');
    expect(await thumb()).toBe(a);
    expect(await repository.checkDerived('p1')).toEqual([]);
  });

  it('skips video and images without a thumbnail, and has none without photos', async () => {
    const { db, repository, id } = await setup();
    expect((await db.summaries.get(id))?.thumbKey).toBeUndefined();
    await repository.media.add(id, 'otherMedia', {
      file: new Blob([Uint8Array.of(1)], { type: 'video/mp4' }),
      fileName: 'v.mp4',
      thumbnail: new Blob([Uint8Array.of(2)], { type: 'image/jpeg' }),
    });
    const bare: MediaInput = { file: photo([1]).file, fileName: 'no-thumb.jpg' };
    await repository.media.add(id, 'front', bare);
    expect('thumbKey' in ((await db.summaries.get(id)) ?? {})).toBe(false);
    const later = await repository.media.add(id, 'otherMedia', photo([2]));
    expect((await db.summaries.get(id))?.thumbKey).toBe(later.ok ? later.item.thumbKey : 'x');
  });

  it('is rebuilt by the derived check when it drifts', async () => {
    const { db, repository, id } = await withThree();
    await db.summaries.update(id, { thumbKey: 'stale' });
    expect(await repository.checkDerived('p1')).toEqual([
      { store: 'summaries', id, problem: 'different' },
    ]);
    await repository.checkDerived('p1', { repair: true });
    expect(await repository.checkDerived('p1')).toEqual([]);
  });
});

describe('deleting a record', () => {
  it('tombstones its media in the same step; undo restores record and media together', async () => {
    const { db, repository, id, ids, names } = await withThree();
    await repository.media.remove(ids[1] ?? '');
    const deleted = await repository.delete(id);
    expect(deleted.ok).toBe(true);
    const items = await db.media.toArray();
    expect(items.every((item) => item.deleted)).toBe(true);
    expect(await db.blobs.count()).toBe(6);
    expect(await repository.media.check('p1')).toEqual([]);

    await repository.undo('p1');
    expect((await repository.get(id))?.deleted).toBe(false);
    expect(await names()).toEqual(['a.jpg', 'c.jpg']);
    expect((await repository.media.get(ids[1] ?? ''))?.deleted).toBe(true);
    expect(await repository.media.check('p1')).toEqual([]);
  });
});

describe('MediaRepository.check', () => {
  it('finds nothing wrong after normal use', async () => {
    const { repository, ids } = await withThree();
    await repository.media.remove(ids[0] ?? '');
    await repository.undo('p1');
    await repository.undo('p1');
    expect(await repository.media.check('p1')).toEqual([]);
  });

  it('finds every kind of break', async () => {
    const { db, repository, id, ids } = await withThree();
    const [a = '', b = '', c = ''] = ids;
    const itemA = await repository.media.get(a);
    const itemC = await repository.media.get(c);
    // A listed item gone, a listed item tombstoned behind the slot's back, an unlisted live item,
    // and a live item whose original is missing.
    await db.media.delete(a);
    await db.media.update(b, { deleted: true });
    await db.records.update(id, { data: { ...(await repository.get(id))?.data, front: [a, b] } });
    await db.blobs.delete(itemC?.blobKey ?? '');
    const problems = await repository.media.check('p1');
    expect(problems.map((p) => [p.problem, p.mediaId]).sort()).toEqual(
      [
        ['missingItem', a],
        ['removedListed', b],
        ['unlisted', c],
        ['missingBlob', c],
      ].sort(),
    );
    expect(itemA).toBeDefined();
  });
});
