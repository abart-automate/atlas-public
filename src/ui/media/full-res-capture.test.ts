import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass, type MediaSlotField } from '../../domain/index.ts';
import { testDatabase, testSession } from '../../persistence/__fixtures__/test-database.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { cameraAccept, FullResCapture } from './full-res-capture.ts';

const slot = (accepts: MediaSlotField['accepts']): MediaSlotField => ({
  id: 's',
  type: 'mediaSlot',
  label: 'S',
  accepts,
  required: false,
  hidden: false,
});

const album = defineClass({
  id: 'album',
  label: 'Album',
  version: 1,
  parts: [
    { id: 'name', type: 'text', label: 'Name', required: true, hidden: false },
    { ...slot(['image']), id: 'photos', label: 'Photos' },
    { ...slot(['audio']), id: 'notes', label: 'Voice notes' },
  ],
});

async function setup() {
  const repository = new RecordRepository({
    db: testDatabase(),
    session: testSession(),
    classes: createClassRegistry([album]),
    migrations: {},
  });
  const draft = repository.newDraft('p1', 'album');
  const saved = await repository.save({ ...draft, data: { ...draft.data, name: 'Panel walk' } });
  if (!saved.ok) throw new Error('save');
  return { repository, id: draft.id };
}

const shot = (name = 'image.jpg', type = 'image/jpeg') =>
  new File([Uint8Array.of(1, 2, 3, 4)], name, { type });
const plain = (f: File): Promise<MediaInput> =>
  Promise.resolve({ file: f, fileName: f.name, mime: f.type });

describe('cameraAccept', () => {
  it('opens the camera for the photo and video kinds a slot takes', () => {
    expect(cameraAccept(slot(['image']))).toBe('image/*');
    expect(cameraAccept(slot(['video']))).toBe('video/*');
    expect(cameraAccept(slot(['image', 'video', 'audio']))).toBe('image/*,video/*');
  });

  it('gives no camera to a slot that takes only audio', () => {
    expect(cameraAccept(slot(['audio']))).toBeUndefined();
  });
});

describe('FullResCapture', () => {
  it('saves each shot before the next is offered, in order, as its own undo step', async () => {
    const { repository, id } = await setup();
    const capture = await FullResCapture.open(repository, id, 'photos', { prepare: plain });
    expect(capture.accept).toBe('image/*');

    const seen: boolean[] = [];
    capture.subscribe(() => seen.push(capture.state.saving));

    const first = capture.saveShot([shot('one.jpg')]);
    expect(capture.canTakeAnother).toBe(false);
    expect((await first)[0]?.ok).toBe(true);
    expect(capture.canTakeAnother).toBe(true);
    await capture.saveShot([shot('two.jpg')]);

    const stored = await repository.media.inSlot(id, 'photos');
    expect(stored.map((m) => m.fileName)).toEqual(['one.jpg', 'two.jpg']);
    expect(capture.state.shots.map((s) => s.fileName)).toEqual(['one.jpg', 'two.jpg']);
    expect(seen).toEqual([true, true, false, true, true, false]);

    await repository.undo('p1');
    expect((await repository.media.inSlot(id, 'photos')).map((m) => m.fileName)).toEqual([
      'one.jpg',
    ]);
  });

  it('refuses a second shot while one is being saved', async () => {
    const { repository, id } = await setup();
    let release = () => {};
    const slow = (f: File) =>
      new Promise<MediaInput>((resolve) => {
        release = () => {
          resolve({ file: f, fileName: f.name, mime: f.type });
        };
      });
    const capture = await FullResCapture.open(repository, id, 'photos', { prepare: slow });
    const first = capture.saveShot([shot()]);
    await expect(capture.saveShot([shot()])).rejects.toThrow('still being saved');
    release();
    await first;
    expect(capture.state.shots).toHaveLength(1);
  });

  it('saves nothing when the camera is closed without a shot', async () => {
    const { repository, id } = await setup();
    const capture = await FullResCapture.open(repository, id, 'photos', { prepare: plain });
    let changes = 0;
    capture.subscribe(() => (changes += 1));
    expect(await capture.saveShot([])).toEqual([]);
    expect(changes).toBe(0);
    expect(capture.state).toEqual({ saving: false, shots: [] });
  });

  it('reports a failed shot and still offers the next one', async () => {
    const { repository, id } = await setup();
    const failing = () => Promise.reject(new Error('decoder gone'));
    const capture = await FullResCapture.open(repository, id, 'photos', { prepare: failing });
    const [outcome] = await capture.saveShot([shot()]);
    expect(outcome).toEqual({ fileName: 'image.jpg', ok: false, error: 'decoder gone' });
    expect(capture.canTakeAnother).toBe(true);
    const wrong = await capture.saveShot([shot('clip.mov', 'video/quicktime')]);
    expect(wrong[0]).toMatchObject({ ok: false, error: 'This slot does not take video/quicktime' });
  });

  it('stops listening after unsubscribe', async () => {
    const { repository, id } = await setup();
    const capture = await FullResCapture.open(repository, id, 'photos', { prepare: plain });
    let changes = 0;
    const stop = capture.subscribe(() => (changes += 1));
    stop();
    await capture.saveShot([shot()]);
    expect(changes).toBe(0);
  });

  it('will not open on a slot without photos or video, or a missing slot or record', async () => {
    const { repository, id } = await setup();
    await expect(FullResCapture.open(repository, id, 'notes')).rejects.toThrow(
      'takes no photos or video',
    );
    await expect(FullResCapture.open(repository, id, 'nope')).rejects.toThrow('not a media slot');
    await expect(FullResCapture.open(repository, 'missing', 'photos')).rejects.toThrow('No record');
  });
});
