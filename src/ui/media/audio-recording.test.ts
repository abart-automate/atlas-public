import { describe, expect, it } from 'vitest';
import { createClassRegistry, defineClass } from '../../domain/index.ts';
import { testDatabase, testSession } from '../../persistence/__fixtures__/test-database.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import {
  AudioRecording,
  chooseAudioType,
  type AudioRecorder,
  type StartRecorder,
} from './audio-recording.ts';
import { baseMimeType, captureFileName, extensionFor } from './capture-names.ts';

const album = defineClass({
  id: 'album',
  label: 'Album',
  version: 1,
  parts: [
    { id: 'name', type: 'text', label: 'Name', required: true, hidden: false },
    {
      id: 'notes',
      type: 'mediaSlot',
      label: 'Voice notes',
      accepts: ['audio'],
      required: false,
      hidden: false,
    },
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
  const saved = await repository.save({ ...draft, data: { ...draft.data, name: 'Panel walk' } });
  if (!saved.ok) throw new Error('save');
  return { repository, id: draft.id };
}

const plain = (f: File): Promise<MediaInput> =>
  Promise.resolve({ file: f, fileName: f.name, mime: f.type });

/** A recorder that gives `type` audio, and counts cancels. */
function fakeRecorder(type = 'audio/mp4; codecs=mp4a.40.2') {
  const log = { started: 0, cancelled: 0 };
  const start: StartRecorder = () => {
    log.started += 1;
    const recorder: AudioRecorder = {
      stop: () => Promise.resolve(new Blob([Uint8Array.of(7, 7, 7)], { type })),
      cancel: () => {
        log.cancelled += 1;
      },
    };
    return Promise.resolve(recorder);
  };
  return { start, log };
}

/** A clock that reads `start`, then moves on by `stepMs` at each reading. */
function clock(stepMs: number, start = new Date(2026, 11, 12, 14, 0, 0, 0)) {
  let ms = start.getTime();
  return () => {
    const at = new Date(ms);
    ms += stepMs;
    return at;
  };
}

describe('chooseAudioType', () => {
  it('prefers AAC in MP4, then WebM and Ogg with Opus', () => {
    expect(chooseAudioType(() => true)).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(chooseAudioType((t) => t.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(chooseAudioType((t) => t === 'audio/ogg;codecs=opus')).toBe('audio/ogg;codecs=opus');
  });

  it('leaves the choice to the browser when none is supported', () => {
    expect(chooseAudioType(() => false)).toBeUndefined();
  });
});

describe('capture names', () => {
  it('drops MIME parameters and finds the usual extension', () => {
    expect(baseMimeType('Audio/MP4; codecs=mp4a.40.2')).toBe('audio/mp4');
    expect(extensionFor('audio/mp4;codecs=mp4a.40.2')).toBe('m4a');
    expect(extensionFor('audio/webm;codecs=opus')).toBe('webm');
    expect(extensionFor('application/x-odd')).toBeUndefined();
  });

  it('names by local time with the fallback extension for an unknown type', () => {
    const at = new Date(2026, 0, 2, 3, 4, 5, 6);
    expect(captureFileName('AUDIO', at, 'audio/x-odd', 'audio')).toBe(
      'AUDIO_20260102_030405_006.audio',
    );
  });
});

describe('AudioRecording', () => {
  it('saves a recording as the slot’s next item, named and stamped by its start', async () => {
    const { repository, id } = await setup();
    const { start } = fakeRecorder();
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start,
      prepare: plain,
      now: clock(12_300),
    });
    const statuses: string[] = [];
    recording.subscribe(() => statuses.push(recording.state.status));

    await recording.start();
    expect(recording.state.status).toBe('recording');
    const outcome = await recording.stop();
    expect(outcome).toMatchObject({ ok: true, fileName: 'AUDIO_20261212_140000_000.m4a' });
    expect(statuses).toEqual(['starting', 'recording', 'saving', 'idle']);
    expect(recording.state).toEqual({ status: 'idle', clips: [outcome] });

    const [item] = await repository.media.inSlot(id, 'notes');
    expect(item).toMatchObject({
      kind: 'audio',
      mime: 'audio/mp4',
      bytes: 3,
      capturedAt: new Date(2026, 11, 12, 14, 0, 0, 0).toISOString(),
      // Measured from start to stop, as the file did not tell.
      durationSec: 12.3,
    });
  });

  it('keeps the length the file reports', async () => {
    const { repository, id } = await setup();
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start: fakeRecorder().start,
      prepare: async (f) => ({ ...(await plain(f)), durationSec: 4.25 }),
      now: clock(60_000),
    });
    await recording.start();
    await recording.stop();
    const [item] = await repository.media.inSlot(id, 'notes');
    expect(item?.durationSec).toBe(4.25);
  });

  it('throws the recording away on cancel, also while the microphone opens', async () => {
    const { repository, id } = await setup();
    const { start, log } = fakeRecorder();
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start,
      prepare: plain,
    });
    await recording.start();
    recording.cancel();
    expect(recording.state.status).toBe('idle');
    expect(log.cancelled).toBe(1);

    const starting = recording.start();
    expect(recording.state.status).toBe('starting');
    recording.cancel();
    await starting;
    expect(recording.state.status).toBe('idle');
    expect(log.cancelled).toBe(2);
    expect(await repository.media.inSlot(id, 'notes')).toEqual([]);
    recording.cancel(); // nothing running: no effect
    expect(log.cancelled).toBe(2);
  });

  it('is idle again when the microphone is refused', async () => {
    const { repository, id } = await setup();
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start: () => Promise.reject(new Error('Permission denied')),
    });
    await expect(recording.start()).rejects.toThrow('Permission denied');
    expect(recording.state).toEqual({ status: 'idle', clips: [] });
  });

  it('refuses a second start and a stop with nothing recording', async () => {
    const { repository, id } = await setup();
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start: fakeRecorder().start,
      prepare: plain,
    });
    await expect(recording.stop()).rejects.toThrow('Nothing is being recorded');
    await recording.start();
    await expect(recording.start()).rejects.toThrow('already running');
  });

  it('reports a recording that fails to stop or save', async () => {
    const { repository, id } = await setup();
    const failing: StartRecorder = () =>
      Promise.resolve({ stop: () => Promise.reject(new Error('lost')), cancel: () => {} });
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start: failing,
      now: clock(0),
    });
    await recording.start();
    expect(await recording.stop()).toEqual({
      fileName: 'AUDIO_20261212_140000_000.audio',
      ok: false,
      error: 'No recording: lost',
    });

    const untyped = await AudioRecording.open(repository, id, 'notes', {
      start: fakeRecorder('').start,
      prepare: plain,
    });
    await untyped.start();
    expect(await untyped.stop()).toMatchObject({
      ok: false,
      error: 'This slot does not take an unknown type',
    });
  });

  it('stops telling a subscriber after unsubscribe', async () => {
    const { repository, id } = await setup();
    const recording = await AudioRecording.open(repository, id, 'notes', {
      start: fakeRecorder().start,
      prepare: plain,
    });
    let changes = 0;
    const stop = recording.subscribe(() => (changes += 1));
    stop();
    await recording.start();
    expect(changes).toBe(0);
  });

  it('will not open on a slot that takes no audio', async () => {
    const { repository, id } = await setup();
    await expect(AudioRecording.open(repository, id, 'photos')).rejects.toThrow('takes no audio');
  });
});
