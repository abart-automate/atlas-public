/**
 * Recording a voice note or a video into a media slot (DECISIONS › Audio format, Video route):
 * start, then stop or cancel. A finished recording is saved through the media repository at once,
 * as its own transaction and undo step (save-per-shot). While recording it is held in memory:
 * closing the app mid-recording loses that clip only.
 *
 * Logic without a screen: the recorder is injected ({@link StartRecorder}; the browser's are in
 * `media-recorders.ts`), so tests use a fake; the hidden `#/spike/media` page drives it now, and
 * the media slot control in Phase 5.
 *
 * @packageDocumentation
 */
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { baseMimeType, captureFileName } from './capture-names.ts';
import { startBrowserRecorder, type Recorder, type StartRecorder } from './media-recorders.ts';
import { prepareMedia } from './prepare-media.ts';
import {
  openSlot,
  saveToSlot,
  type PrepareFile,
  type SaveOutcome,
  type SlotTarget,
} from './save-to-slot.ts';

/** What can be recorded, and how its files are named. */
const KINDS = {
  audio: { prefix: 'AUDIO', fallback: 'audio', device: 'microphone' },
  video: { prefix: 'VID', fallback: 'video', device: 'camera' },
} as const;

/** What a recording is: a voice note or a video. */
export type ClipKind = keyof typeof KINDS;

/** What a recording screen shows. */
export interface ClipState {
  /** `starting` while the microphone or camera opens; Stop is offered only once `recording`. */
  readonly status: 'idle' | 'starting' | 'recording' | 'saving';
  /** When the current recording started, while starting or recording. */
  readonly startedAt?: Date;
  /** One outcome per saved recording, oldest first. */
  readonly clips: readonly SaveOutcome[];
}

/** Options for {@link ClipRecording.open}. */
export interface ClipOptions {
  /** What is recorded; the slot must take it. */
  readonly kind: ClipKind;
  /** Starts a recorder; for audio, the browser's microphone by default. Required for video. */
  readonly start?: StartRecorder;
  /** Prepares a recording for saving; the browser pipeline by default. */
  readonly prepare?: PrepareFile;
  /** The clock, for each recording's name, capture time and length. */
  readonly now?: () => Date;
}

/** One recording session (voice notes or video) on one media slot that takes that kind. */
export class ClipRecording {
  #state: ClipState = { status: 'idle', clips: [] };
  readonly #listeners = new Set<() => void>();
  readonly #target: SlotTarget;
  readonly #kind: ClipKind;
  readonly #start: StartRecorder;
  readonly #prepare: PrepareFile;
  readonly #now: () => Date;
  #recorder: Recorder | undefined;
  /** Counts starts and cancels, so a recorder that opens after a cancel is thrown away. */
  #attempt = 0;

  private constructor(target: SlotTarget, options: Required<ClipOptions>) {
    if (!target.slot.accepts.includes(options.kind)) {
      throw new Error(`"${target.slotPath}" takes no ${options.kind}`);
    }
    this.#target = target;
    this.#kind = options.kind;
    this.#start = options.start;
    this.#prepare = options.prepare;
    this.#now = options.now;
  }

  /**
   * Starts a session on the media slot at `slotPath` of record `recordId`. Throws when the slot
   * does not exist or does not take `kind`, or when video is asked for without a recorder.
   */
  static async open(
    repository: RecordRepository,
    recordId: string,
    slotPath: string,
    { kind, start, prepare = prepareMedia, now = () => new Date() }: ClipOptions,
  ): Promise<ClipRecording> {
    const recorder = start ?? (kind === 'audio' ? startBrowserRecorder : undefined);
    if (recorder === undefined) throw new Error(`A ${kind} recorder is needed`);
    const target = await openSlot(repository, recordId, slotPath);
    return new ClipRecording(target, { kind, start: recorder, prepare, now });
  }

  /** The current state; a new object after every change. */
  get state(): ClipState {
    return this.#state;
  }

  /** Calls `listener` after every change; returns the unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Opens the microphone (and camera) and starts recording. Throws when a recording is already
   * running or being saved, or when the device cannot be opened (permission refused): the session
   * is then idle again.
   */
  async start(): Promise<void> {
    if (this.#state.status !== 'idle') throw new Error('A recording is already running');
    const startedAt = this.#now();
    this.#attempt += 1;
    const attempt = this.#attempt;
    this.#set({ status: 'starting', startedAt });
    try {
      const recorder = await this.#start();
      // Cancelled while the device was opening.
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
    const { prefix, fallback } = KINDS[this.#kind];
    const fileName = (type: string) => captureFileName(prefix, startedAt, type, fallback);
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
   * Ends the recording without saving it, also while the device is still opening. Does
   * nothing when nothing is being recorded.
   */
  cancel(): void {
    if (this.#state.status !== 'starting' && this.#state.status !== 'recording') return;
    this.#attempt += 1;
    this.#recorder?.cancel();
    this.#recorder = undefined;
    this.#set({ status: 'idle', startedAt: undefined });
  }

  #set(change: { readonly [K in keyof ClipState]?: ClipState[K] | undefined }): void {
    const { startedAt, ...rest } = { ...this.#state, ...change };
    const status = rest.status ?? this.#state.status;
    const clips = rest.clips ?? this.#state.clips;
    this.#state = startedAt === undefined ? { status, clips } : { status, clips, startedAt };
    for (const listener of this.#listeners) listener();
  }
}
