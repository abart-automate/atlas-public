/**
 * Full-res capture (DECISIONS › Capture): the phone's own camera, opened through
 * `<input type="file" accept="image/*" capture="environment">`, then "Take another". The browser
 * opens the camera only from a tap, so the loop is the user's: each shot is saved through the
 * media repository (save-per-shot) before "Take another" is offered again, so a crash or a closed
 * app loses at most the shot being saved.
 *
 * This is logic without a screen: the hidden `#/spike/media` page drives it now, and the media
 * slot control drives it in Phase 5.
 *
 * @packageDocumentation
 */
import type { MediaSlotField } from '../../domain/index.ts';
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { prepareMedia } from './prepare-media.ts';
import {
  openSlot,
  saveToSlot,
  type PrepareFile,
  type SaveOutcome,
  type SlotTarget,
} from './save-to-slot.ts';

// ANDROID-RISK: R-04 (Chrome may discard the tab while the camera app is open, losing that shot),
// R-08 (`capture` with `image/*,video/*` may not offer a photo/video switch on Android).

/** The camera opens for photos and video only; audio is recorded in the app. */
const CAMERA_KINDS = ['image', 'video'] as const;

/**
 * The `accept` value for the camera input of `slot` (`image/*`, `video/*` or both), or `undefined`
 * when the slot takes neither, so it has no camera button.
 */
export function cameraAccept(slot: MediaSlotField): string | undefined {
  const types = CAMERA_KINDS.filter((kind) => slot.accepts.includes(kind)).map((k) => `${k}/*`);
  return types.length === 0 ? undefined : types.join(',');
}

/** What a capture screen shows: whether a shot is being saved, and every shot so far. */
export interface FullResState {
  /** True while a shot is being saved; "Take another" waits for it. */
  readonly saving: boolean;
  /** One outcome per shot, oldest first. */
  readonly shots: readonly SaveOutcome[];
}

/** Options for {@link FullResCapture.open}. */
export interface FullResOptions {
  /** Prepares a shot for saving; the browser pipeline by default. */
  readonly prepare?: PrepareFile;
}

/**
 * One Full-res capture session on one media slot. Subscribe to it (it fits React's
 * `useSyncExternalStore`), open the camera input with {@link accept}, and hand each pick to
 * {@link saveShot}.
 */
export class FullResCapture {
  /** The `accept` value for the camera input. */
  readonly accept: string;
  #state: FullResState = { saving: false, shots: [] };
  readonly #listeners = new Set<() => void>();
  readonly #target: SlotTarget;
  readonly #prepare: PrepareFile;

  private constructor(target: SlotTarget, prepare: PrepareFile) {
    const accept = cameraAccept(target.slot);
    if (accept === undefined) throw new Error(`"${target.slotPath}" takes no photos or video`);
    this.accept = accept;
    this.#target = target;
    this.#prepare = prepare;
  }

  /**
   * Starts a session on the media slot at `slotPath` of record `recordId`. Throws when the slot
   * does not exist or takes neither photos nor video.
   */
  static async open(
    repository: RecordRepository,
    recordId: string,
    slotPath: string,
    { prepare = prepareMedia }: FullResOptions = {},
  ): Promise<FullResCapture> {
    return new FullResCapture(await openSlot(repository, recordId, slotPath), prepare);
  }

  /** The current state; a new object after every change. */
  get state(): FullResState {
    return this.#state;
  }

  /** Whether "Take another" may be offered: no shot is being saved. */
  get canTakeAnother(): boolean {
    return !this.#state.saving;
  }

  /** Calls `listener` after every change; returns the unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Saves what the camera input returned. Nothing picked (the camera was closed without a shot)
   * saves nothing. Several files (a browser that allows it) are saved one by one, in order. Throws
   * when called while a shot is still being saved: the screen must not offer the camera then.
   */
  async saveShot(files: Iterable<File>): Promise<SaveOutcome[]> {
    if (this.#state.saving) throw new Error('A shot is still being saved');
    const list = [...files];
    if (list.length === 0) return [];
    this.#set({ saving: true });
    const outcomes: SaveOutcome[] = [];
    try {
      for (const file of list) {
        const outcome = await saveToSlot(this.#target, file, this.#prepare);
        outcomes.push(outcome);
        this.#set({ shots: [...this.#state.shots, outcome] });
      }
    } finally {
      this.#set({ saving: false });
    }
    return outcomes;
  }

  #set(change: Partial<FullResState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}
