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
