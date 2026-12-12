/**
 * Rapid capture, the default mode (DECISIONS › Capture): continuous shots from the in-app camera.
 * The shutter takes a shot at once, then the shot is saved through the media repository
 * (save-per-shot); saves run one at a time in shot order, each its own transaction and undo step.
 * So the user can keep shooting while earlier shots are still being prepared and saved. At most
 * {@link MAX_PENDING_SHOTS} wait in memory: a crash loses only those, and the shutter waits when
 * the queue is full.
 *
 * Logic without a screen: the camera is injected ({@link RapidCamera}), so tests use a fake; the
 * hidden `#/spike/media` page drives it now, and the media slot control in Phase 5.
 *
 * @packageDocumentation
 */
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { prepareMedia } from './prepare-media.ts';
import {
  openSlot,
  saveToSlot,
  type PrepareFile,
  type SaveOutcome,
  type SlotTarget,
} from './save-to-slot.ts';

/** The most shots taken but not yet saved; the shutter waits past it. */
export const MAX_PENDING_SHOTS = 3;

/** What Rapid capture needs from a camera: one shot per call. */
export interface RapidCamera {
  shoot(): Promise<Blob>;
}

/** What a capture screen shows. */
export interface RapidState {
  /** Shots taken (or being taken) and not yet saved. */
  readonly pending: number;
  /** One outcome per shot, in shot order. */
  readonly shots: readonly SaveOutcome[];
}

/** Options for {@link RapidCapture.open}. */
export interface RapidOptions {
  readonly camera: RapidCamera;
  /** Prepares a shot for saving; the browser pipeline by default. */
  readonly prepare?: PrepareFile;
  /** The clock, for each shot's name and capture time. */
  readonly now?: () => Date;
}

/** File extensions for the photo types a camera gives. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

/**
 * A name for a shot taken at `at` (local time, to the millisecond, so a burst never repeats one):
 * `IMG_20261212_135318_123.jpg`. A camera shot has no name of its own.
 */
export function shotFileName(at: Date, mime: string): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  const date = `${String(at.getFullYear())}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  const extension = EXTENSIONS[mime] ?? 'jpg';
  return `IMG_${date}_${time}_${pad(at.getMilliseconds(), 3)}.${extension}`;
}

/**
 * One Rapid capture session on one media slot that takes photos. Subscribe to it (it fits React's
 * `useSyncExternalStore`) and call {@link shoot} from the shutter.
 */
export class RapidCapture {
  #state: RapidState = { pending: 0, shots: [] };
  readonly #listeners = new Set<() => void>();
  readonly #target: SlotTarget;
  readonly #camera: RapidCamera;
  readonly #prepare: PrepareFile;
  readonly #now: () => Date;
  /** The shot being taken: shots are taken one at a time. */
  #taking: Promise<unknown> = Promise.resolve();
  /** The save queue: saves run one at a time, in shot order. */
  #saving: Promise<unknown> = Promise.resolve();

  private constructor(target: SlotTarget, options: Required<RapidOptions>) {
    if (!target.slot.accepts.includes('image')) {
      throw new Error(`"${target.slotPath}" takes no photos`);
    }
    this.#target = target;
    this.#camera = options.camera;
    this.#prepare = options.prepare;
    this.#now = options.now;
  }

  /**
   * Starts a session on the media slot at `slotPath` of record `recordId`. Throws when the slot
   * does not exist or takes no photos.
   */
  static async open(
    repository: RecordRepository,
    recordId: string,
    slotPath: string,
    { camera, prepare = prepareMedia, now = () => new Date() }: RapidOptions,
  ): Promise<RapidCapture> {
    const target = await openSlot(repository, recordId, slotPath);
    return new RapidCapture(target, { camera, prepare, now });
  }

  /** The current state; a new object after every change. */
  get state(): RapidState {
    return this.#state;
  }

  /** Whether the shutter may be pressed: fewer than {@link MAX_PENDING_SHOTS} shots wait. */
  get canShoot(): boolean {
    return this.#state.pending < MAX_PENDING_SHOTS;
  }

  /** Calls `listener` after every change; returns the unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Takes a shot and queues it for saving; resolves with its outcome once it is saved. A shot the
   * camera fails to take is reported like a failed save. Throws when the queue is full: the
   * screen must not offer the shutter then.
   */
  shoot(): Promise<SaveOutcome> {
    if (!this.canShoot) throw new Error('Too many shots are waiting to be saved');
    this.#set({ pending: this.#state.pending + 1 });
    const shot = this.#taking.then(() => this.#take());
    this.#taking = shot;
    const saved = Promise.all([shot, this.#saving]).then(([taken]) => this.#save(taken));
    this.#saving = saved;
    return saved;
  }

  /** Resolves when every shot taken so far has been saved (or has failed). */
  async whenIdle(): Promise<void> {
    await this.#saving;
  }

  /** Takes one shot: a named file stamped with its moment, or the camera's error. */
  async #take(): Promise<{ file: File; at: Date } | { fileName: string; error: string }> {
    const at = this.#now();
    try {
      const blob = await this.#camera.shoot();
      const type = blob.type === '' ? 'image/jpeg' : blob.type;
      const file = new File([blob], shotFileName(at, type), { type, lastModified: at.getTime() });
      return { file, at };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { fileName: shotFileName(at, 'image/jpeg'), error: `No shot: ${message}` };
    }
  }

  /** Saves a taken shot; its capture time is the shutter's moment unless its EXIF says else. */
  async #save(
    taken: { file: File; at: Date } | { fileName: string; error: string },
  ): Promise<SaveOutcome> {
    const outcome: SaveOutcome =
      'error' in taken
        ? { fileName: taken.fileName, ok: false, error: taken.error }
        : await saveToSlot(this.#target, taken.file, async (file) => {
            const input = await this.#prepare(file);
            return { ...input, capturedAt: input.capturedAt ?? taken.at.toISOString() };
          });
    this.#set({ pending: this.#state.pending - 1, shots: [...this.#state.shots, outcome] });
    return outcome;
  }

  #set(change: Partial<RapidState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}
