import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass } from '../../domain/index.ts';
import { testDatabase, testSession } from '../../persistence/__fixtures__/test-database.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { chooseShotMethod } from './camera-device.ts';
import {
  MAX_PENDING_SHOTS,
  RapidCapture,
  shotFileName,
  type RapidCamera,
} from './rapid-capture.ts';

const album = defineClass({
  id: 'album',
  label: 'Album',
  version: 1,
  parts: [
    { id: 'name', type: 'text', label: 'Name', required: true, hidden: false },
    {
      id: 'photos',
      type: 'mediaSlot',
      label: 'Photos',
      accepts: ['image'],
      required: false,
      hidden: false,
    },
    {
      id: 'clips',
      type: 'mediaSlot',
      label: 'Clips',
      accepts: ['video'],
      required: false,
      hidden: false,
    },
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

const plain = (f: File): Promise<MediaInput> =>
  Promise.resolve({ file: f, fileName: f.name, mime: f.type });

/** A camera whose shots are numbered bytes, of the given type. */
function fakeCamera(type = 'image/jpeg'): RapidCamera & { taken: number } {
  const camera = {
    taken: 0,
    shoot: () => {
      camera.taken += 1;
      return Promise.resolve(new Blob([Uint8Array.of(camera.taken)], { type }));
    },
  };
  return camera;
}

/** A clock that moves on 250 ms at each reading. */
function ticking(start = new Date(2026, 11, 12, 13, 53, 18, 0)) {
  let ms = start.getTime();
  return () => {
    const at = new Date(ms);
    ms += 250;
    return at;
  };
}

/** A gate that holds a step until opened. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe('shotFileName', () => {
  it('names a shot by its local time to the millisecond, with the extension of its type', () => {
    const at = new Date(2026, 11, 12, 9, 5, 7, 42);
    expect(shotFileName(at, 'image/jpeg')).toBe('IMG_20261212_090507_042.jpg');
    expect(shotFileName(at, 'image/png')).toBe('IMG_20261212_090507_042.png');
    expect(shotFileName(at, 'image/x-odd')).toBe('IMG_20261212_090507_042.jpg');
  });
});

describe('chooseShotMethod', () => {
  it('uses a frame when the stream has the photo size, either way round', () => {
    expect(chooseShotMethod({ width: 3024, height: 4032 }, { width: 4032, height: 3024 })).toBe(
      'frame',
    );
  });

  it('uses a still photo when the stream is smaller than the photo', () => {
    expect(chooseShotMethod({ width: 1920, height: 1080 }, { width: 4000, height: 3000 })).toBe(
      'photo',
    );
  });

  it('uses a still photo when the stream size is unknown but the photo size is known', () => {
    expect(chooseShotMethod({}, { width: 4000, height: 3000 })).toBe('photo');
  });

  it('uses a frame when there is no still-photo size', () => {
    expect(chooseShotMethod({ width: 1920, height: 1080 }, undefined)).toBe('frame');
    expect(chooseShotMethod({ width: 1920 }, { width: 4000 })).toBe('frame');
  });
});

describe('RapidCapture', () => {
  it('saves each shot in shot order, named and stamped with the moment of the shutter', async () => {
    const { repository, id } = await setup();
    const camera = fakeCamera();
    const capture = await RapidCapture.open(repository, id, 'photos', {
      camera,
      prepare: plain,
      now: ticking(),
    });
    const outcomes = await Promise.all([capture.shoot(), capture.shoot(), capture.shoot()]);
    expect(outcomes.every((o) => o.ok)).toBe(true);

    const stored = await repository.media.inSlot(id, 'photos');
    expect(stored.map((m) => m.fileName)).toEqual([
      'IMG_20261212_135318_000.jpg',
      'IMG_20261212_135318_250.jpg',
      'IMG_20261212_135318_500.jpg',
    ]);
    expect(stored.map((m) => m.capturedAt)).toEqual([
      new Date(2026, 11, 12, 13, 53, 18, 0).toISOString(),
      new Date(2026, 11, 12, 13, 53, 18, 250).toISOString(),
      new Date(2026, 11, 12, 13, 53, 18, 500).toISOString(),
    ]);
    // Each shot's own bytes, in order.
    const bytes = await Promise.all(
      stored.map(async (m) => {
        const blob = await repository.media.blob(m.blobKey);
        return blob === undefined ? -1 : new Uint8Array(await blob.arrayBuffer())[0];
      }),
    );
    expect(bytes).toEqual([1, 2, 3]);
    expect(capture.state.pending).toBe(0);
    expect(capture.state.shots.map((s) => s.fileName)).toEqual(stored.map((m) => m.fileName));

    // One undo step per shot.
    await repository.undo('p1');
    expect(await repository.media.inSlot(id, 'photos')).toHaveLength(2);
  });

  it('keeps an EXIF capture time when the shot has one', async () => {
    const { repository, id } = await setup();
    const capture = await RapidCapture.open(repository, id, 'photos', {
      camera: fakeCamera(),
      prepare: (f) =>
        Promise.resolve({ file: f, fileName: f.name, capturedAt: '2026-12-12T08:00:00.000Z' }),
    });
    await capture.shoot();
    const [item] = await repository.media.inSlot(id, 'photos');
    expect(item?.capturedAt).toBe('2026-12-12T08:00:00.000Z');
  });

  it('lets the user keep shooting while saves wait, up to the queue limit', async () => {
    const { repository, id } = await setup();
    const hold = gate();
    const capture = await RapidCapture.open(repository, id, 'photos', {
      camera: fakeCamera(),
      prepare: async (f) => {
        await hold.opened;
        return plain(f);
      },
    });
    const shots = Array.from({ length: MAX_PENDING_SHOTS }, () => capture.shoot());
    expect(capture.state.pending).toBe(MAX_PENDING_SHOTS);
    expect(capture.canShoot).toBe(false);
    expect(() => capture.shoot()).toThrow('waiting to be saved');

    hold.open();
    await Promise.all(shots);
    expect(capture.canShoot).toBe(true);
    expect(await repository.media.inSlot(id, 'photos')).toHaveLength(MAX_PENDING_SHOTS);
  });

  it('reports a shot the camera failed to take, and carries on', async () => {
    const { repository, id } = await setup();
    let calls = 0;
    const camera: RapidCamera = {
      shoot: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('camera busy'))
          : Promise.resolve(new Blob([Uint8Array.of(9)], { type: '' }));
      },
    };
    const capture = await RapidCapture.open(repository, id, 'photos', {
      camera,
      prepare: plain,
      now: ticking(),
    });
    const [failed, saved] = await Promise.all([capture.shoot(), capture.shoot()]);
    expect(failed).toEqual({
      fileName: 'IMG_20261212_135318_000.jpg',
      ok: false,
      error: 'No shot: camera busy',
    });
    // A shot without a type is taken as JPEG.
    expect(saved).toMatchObject({ ok: true, fileName: 'IMG_20261212_135318_250.jpg' });
    await capture.whenIdle();
    expect(capture.state).toMatchObject({ pending: 0 });
    expect(capture.state.shots).toHaveLength(2);
  });

  it('reports a shot that fails to save, and carries on', async () => {
    const { repository, id } = await setup();
    let calls = 0;
    const capture = await RapidCapture.open(repository, id, 'photos', {
      camera: fakeCamera(),
      prepare: (f) => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('no memory')) : plain(f);
      },
    });
    const [first, second] = await Promise.all([capture.shoot(), capture.shoot()]);
    expect(first).toMatchObject({ ok: false, error: 'no memory' });
    expect(second.ok).toBe(true);
  });

  it('tells subscribers of each change until they unsubscribe', async () => {
    const { repository, id } = await setup();
    const capture = await RapidCapture.open(repository, id, 'photos', {
      camera: fakeCamera(),
      prepare: plain,
    });
    const pending: number[] = [];
    const stop = capture.subscribe(() => pending.push(capture.state.pending));
    await capture.shoot();
    stop();
    await capture.shoot();
    expect(pending).toEqual([1, 0]);
  });

  it('will not open on a slot that takes no photos', async () => {
    const { repository, id } = await setup();
    await expect(
      RapidCapture.open(repository, id, 'clips', { camera: fakeCamera() }),
    ).rejects.toThrow('takes no photos');
  });
});
