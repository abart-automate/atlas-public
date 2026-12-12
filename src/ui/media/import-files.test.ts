import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass } from '../../domain/index.ts';
import { testDatabase, testSession } from '../../persistence/__fixtures__/test-database.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { importFiles, type ImportProgress } from './import-files.ts';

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
  const saved = await repository.save({ ...draft, data: { ...draft.data, name: 'Site walk' } });
  if (!saved.ok) throw new Error('save');
  return { repository, id: draft.id };
}

const file = (name: string, type: string) => new File([Uint8Array.of(1, 2, 3)], name, { type });
/** Prepares without a browser: the file as it is. */
const plain = (f: File): Promise<MediaInput> =>
  Promise.resolve({ file: f, fileName: f.name, mime: f.type });

describe('importFiles', () => {
  it('saves each file in order with its own name, reporting progress', async () => {
    const { repository, id } = await setup();
    const progress: ImportProgress[] = [];
    const files = ['IMG_1.JPG', 'IMG_2.HEIC', 'IMG_3.PNG'].map((n, i) =>
      file(n, ['image/jpeg', 'image/heic', 'image/png'][i] ?? ''),
    );
    const outcomes = await importFiles(repository, id, 'photos', files, {
      prepare: plain,
      onProgress: (p) => progress.push(p),
    });
    expect(outcomes.map((o) => [o.fileName, o.ok])).toEqual([
      ['IMG_1.JPG', true],
      ['IMG_2.HEIC', true],
      ['IMG_3.PNG', true],
    ]);
    expect(progress.map((p) => [p.done, p.total])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    const stored = await repository.media.inSlot(id, 'photos');
    expect(stored.map((m) => m.fileName)).toEqual(['IMG_1.JPG', 'IMG_2.HEIC', 'IMG_3.PNG']);
    expect(stored.every((m) => m.bytes === 3)).toBe(true);
  });

  it('refuses files the slot does not take without preparing them, and carries on', async () => {
    const { repository, id } = await setup();
    const prepared: string[] = [];
    const outcomes = await importFiles(
      repository,
      id,
      'photos',
      [file('walk.mov', 'video/quicktime'), file('ok.jpg', 'image/jpeg'), file('notes', '')],
      {
        prepare: (f) => {
          prepared.push(f.name);
          return plain(f);
        },
      },
    );
    expect(outcomes).toEqual([
      { fileName: 'walk.mov', ok: false, error: 'This slot does not take video/quicktime' },
      expect.objectContaining({ fileName: 'ok.jpg', ok: true }),
      { fileName: 'notes', ok: false, error: 'This slot does not take an unknown type' },
    ]);
    expect(prepared).toEqual(['ok.jpg']);
  });

  it('reports a file that fails to prepare or save, and saves the rest', async () => {
    const { repository, id } = await setup();
    const outcomes = await importFiles(
      repository,
      id,
      'photos',
      [
        file('bad.jpg', 'image/jpeg'),
        file('good.jpg', 'image/jpeg'),
        file('odd.jpg', 'image/jpeg'),
      ],
      {
        prepare: (f) => {
          if (f.name === 'bad.jpg') return Promise.reject(new Error('unreadable'));
          if (f.name === 'odd.jpg')
            return Promise.resolve({ ...{ file: f, fileName: f.name }, orientation: 99 });
          return plain(f);
        },
      },
    );
    expect(outcomes[0]).toEqual({ fileName: 'bad.jpg', ok: false, error: 'unreadable' });
    expect(outcomes[1]?.ok).toBe(true);
    expect(outcomes[2]?.ok).toBe(false);
    expect((await repository.media.inSlot(id, 'photos')).map((m) => m.fileName)).toEqual([
      'good.jpg',
    ]);
  });

  it('refuses an unknown record or a path that is not a media slot', async () => {
    const { repository, id } = await setup();
    await expect(importFiles(repository, 'nope', 'photos', [])).rejects.toThrow('No record');
    await expect(importFiles(repository, id, 'name', [])).rejects.toThrow('not a media slot');
  });
});
