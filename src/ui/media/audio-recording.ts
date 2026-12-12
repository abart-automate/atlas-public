/**
 * Audio recording into a media slot with `MediaRecorder` (DECISIONS › Audio format): AAC in MP4
 * when the browser records it, otherwise the first supported type. A finished recording is saved
 * through the media repository at once, as its own transaction and undo step (save-per-shot).
 * While recording, the audio is held in memory: closing the app mid-recording loses that clip
 * only.
 *
 * Logic without a screen: the recorder is injected ({@link StartRecorder}), so tests use a fake;
 * the hidden `#/spike/media` page drives it now, and the media slot control in Phase 5.
 *
 * @packageDocumentation
 */
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { baseMimeType, captureFileName } from './capture-names.ts';
import { prepareMedia } from './prepare-media.ts';
import {
  openSlot,
  saveToSlot,
  type PrepareFile,
  type SaveOutcome,
  type SlotTarget,
} from './save-to-slot.ts';

// ANDROID-RISK: R-06 (Chrome on Android may record only WebM/Opus; whether the iPhone plays it is
// unchecked).

/** Recording types in order of preference: AAC in MP4 plays on every target (spike C4). */
export const AUDIO_TYPE_PREFERENCE = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
] as const;

/**
 * The first type in {@link AUDIO_TYPE_PREFERENCE} that `isSupported` accepts, or `undefined` to let
 * the browser pick its own.
 */
export function chooseAudioType(isSupported: (type: string) => boolean): string | undefined {
  return AUDIO_TYPE_PREFERENCE.find((type) => isSupported(type));
}

/** A recording in progress. */
export interface AudioRecorder {
  /** Ends the recording and gives the audio, typed by the recorder. */
  stop(): Promise<Blob>;
  /** Ends the recording and throws the audio away. */
  cancel(): void;
}

/** Opens the microphone and starts recording. */
export type StartRecorder = () => Promise<AudioRecorder>;

/** How often the recorder hands over data while recording, in ms. */
const CHUNK_MS = 1000;

/** The browser's recorder: the microphone through `MediaRecorder`, in the preferred type. */
export const startBrowserRecorder: StartRecorder = async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  const release = () => {
    stream.getTracks().forEach((track) => {
      track.stop();
    });
  };
  try {
    const mimeType = chooseAudioType((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType === undefined ? {} : { mimeType });
    const chunks: Blob[] = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.start(CHUNK_MS);
    return {
      stop: () =>
        new Promise<Blob>((resolve) => {
          recorder.addEventListener(
            'stop',
            () => {
              release();
              resolve(new Blob(chunks, { type: recorder.mimeType }));
            },
            { once: true },
          );
          recorder.stop();
        }),
      cancel: () => {
        if (recorder.state !== 'inactive') recorder.stop();
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
};

/** What a recording screen shows. */
export interface AudioState {
  /** `starting` while the microphone opens; Stop is offered only once `recording`. */
  readonly status: 'idle' | 'starting' | 'recording' | 'saving';
  /** When the current recording started, while starting or recording. */
  readonly startedAt?: Date;
  /** One outcome per saved recording, oldest first. */
  readonly clips: readonly SaveOutcome[];
}

/** Options for {@link AudioRecording.open}. */
export interface AudioOptions {
  /** Starts a recorder; the browser's by default. */
  readonly start?: StartRecorder;
  /** Prepares a recording for saving; the browser pipeline by default. */
  readonly prepare?: PrepareFile;
  /** The clock, for each recording's name, capture time and length. */
  readonly now?: () => Date;
}

/** One audio recording session on one media slot that takes audio. */
export class AudioRecording {
  #state: AudioState = { status: 'idle', clips: [] };
  readonly #listeners = new Set<() => void>();
  readonly #target: SlotTarget;
  readonly #start: StartRecorder;
  readonly #prepare: PrepareFile;
  readonly #now: () => Date;
  #recorder: AudioRecorder | undefined;
  /** Counts starts and cancels, so a recorder that opens after a cancel is thrown away. */
  #attempt = 0;

  private constructor(target: SlotTarget, options: Required<AudioOptions>) {
    if (!target.slot.accepts.includes('audio')) {
      throw new Error(`"${target.slotPath}" takes no audio`);
    }
    this.#target = target;
    this.#start = options.start;
    this.#prepare = options.prepare;
    this.#now = options.now;
  }

  /**
   * Starts a session on the media slot at `slotPath` of record `recordId`. Throws when the slot
   * does not exist or takes no audio.
   */
  static async open(
    repository: RecordRepository,
    recordId: string,
    slotPath: string,
    {
      start = startBrowserRecorder,
      prepare = prepareMedia,
      now = () => new Date(),
    }: AudioOptions = {},
  ): Promise<AudioRecording> {
    const target = await openSlot(repository, recordId, slotPath);
    return new AudioRecording(target, { start, prepare, now });
  }

  /** The current state; a new object after every change. */
  get state(): AudioState {
    return this.#state;
  }

  /** Calls `listener` after every change; returns the unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Opens the microphone and starts recording. Throws when a recording is already running or
   * being saved, or when the microphone cannot be opened (permission refused): the session is
   * then idle again.
   */
  async start(): Promise<void> {
    if (this.#state.status !== 'idle') throw new Error('A recording is already running');
    const startedAt = this.#now();
    this.#attempt += 1;
    const attempt = this.#attempt;
    this.#set({ status: 'starting', startedAt });
    try {
      const recorder = await this.#start();
      // Cancelled while the microphone was opening.
      if (attempt !== this.#attempt) {
        recorder.cancel();
        return;
      }
      this.#recorder = recorder;
      this.#set({ status: 'recording' });
    } catch (error) {
      if (attempt === this.#attempt) this.#set({ status: 'idle', startedAt: undefined });
      throw error;
    }
  }

  /**
   * Ends the recording and saves it: named by its start, stamped with its start as the capture
   * time, and given its measured length when the file does not tell. Throws when nothing is
   * being recorded.
   */
  async stop(): Promise<SaveOutcome> {
    const recorder = this.#recorder;
    const { startedAt } = this.#state;
    if (this.#state.status !== 'recording' || recorder === undefined || startedAt === undefined) {
      throw new Error('Nothing is being recorded');
    }
    this.#recorder = undefined;
    this.#set({ status: 'saving' });
    let outcome: SaveOutcome;
    const fileName = (type: string) => captureFileName('AUDIO', startedAt, type, 'audio');
    try {
      const blob = await recorder.stop();
      const seconds = Math.max(0, (this.#now().getTime() - startedAt.getTime()) / 1000);
      const type = baseMimeType(blob.type);
      const file = new File([blob], fileName(type), {
        type,
        lastModified: startedAt.getTime(),
      });
      outcome = await saveToSlot(this.#target, file, async (f) => {
        const input = await this.#prepare(f);
        return {
          ...input,
          capturedAt: input.capturedAt ?? startedAt.toISOString(),
          durationSec: input.durationSec ?? Math.round(seconds * 10) / 10,
        };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outcome = { fileName: fileName(''), ok: false, error: `No recording: ${message}` };
    }
    this.#set({
      status: 'idle',
      startedAt: undefined,
      clips: [...this.#state.clips, outcome],
    });
    return outcome;
  }

  /**
   * Ends the recording without saving it, also while the microphone is still opening. Does
   * nothing when nothing is being recorded.
   */
  cancel(): void {
    if (this.#state.status !== 'starting' && this.#state.status !== 'recording') return;
    this.#attempt += 1;
    this.#recorder?.cancel();
    this.#recorder = undefined;
    this.#set({ status: 'idle', startedAt: undefined });
  }

  #set(change: { readonly [K in keyof AudioState]?: AudioState[K] | undefined }): void {
    const { startedAt, ...rest } = { ...this.#state, ...change };
    const status = rest.status ?? this.#state.status;
    const clips = rest.clips ?? this.#state.clips;
    this.#state = startedAt === undefined ? { status, clips } : { status, clips, startedAt };
    for (const listener of this.#listeners) listener();
  }
}
