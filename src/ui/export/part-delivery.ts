/**
 * Sending an export's ZIP parts out of the app (Phase 4 B2): one part per tap, through the share
 * sheet or a download (DECISIONS › Export parts), with "part 2 of 5" progress. A cancelled or
 * failed part can be sent again; earlier parts are never re-read. Product screens come in
 * Phase 5; this is the logic they and the device check use.
 *
 * Safari opens the share sheet only straight from a tap, so `send` calls the share function
 * before it awaits anything: call it directly from the tap handler.
 *
 * @packageDocumentation
 */
import { shareOrDownload, type ShareResult } from './share-file.ts';

/** A part ready to send. */
export interface DeliveryPart {
  readonly number: number;
  readonly fileName: string;
  readonly blob: Blob;
}

/** Where a part stands. */
export type PartState = 'waiting' | 'sending' | ShareResult | 'failed';

/** Every part's state, in order, and the next one to send. */
export interface DeliveryStatus {
  readonly parts: readonly {
    readonly number: number;
    readonly fileName: string;
    readonly state: PartState;
  }[];
  /** The first part not yet shared or downloaded; `undefined` once all are out. */
  readonly next?: number;
  /** "Part 2 of 5", for the next part. */
  readonly label: string;
  readonly done: boolean;
}

/** Sends parts one at a time and keeps their states. */
export class PartDelivery {
  readonly #parts: readonly DeliveryPart[];
  readonly #share: (file: File) => Promise<ShareResult>;
  readonly #states: Map<number, PartState>;

  constructor(
    parts: readonly DeliveryPart[],
    share: (file: File) => Promise<ShareResult> = shareOrDownload,
  ) {
    this.#parts = [...parts].sort((a, b) => a.number - b.number);
    this.#share = share;
    this.#states = new Map(this.#parts.map((part) => [part.number, 'waiting']));
  }

  /** Where every part stands. */
  status(): DeliveryStatus {
    const out = (state: PartState | undefined) => state === 'shared' || state === 'downloaded';
    const next = this.#parts.find((part) => !out(this.#states.get(part.number)))?.number;
    const total = this.#parts.length;
    return {
      parts: this.#parts.map((part) => ({
        number: part.number,
        fileName: part.fileName,
        state: this.#states.get(part.number) ?? 'waiting',
      })),
      ...(next === undefined ? {} : { next }),
      label:
        next === undefined
          ? `All ${String(total)} parts sent`
          : `Part ${String(next)} of ${String(total)}`,
      done: next === undefined,
    };
  }

  /**
   * Sends part `number` (the next one by default). Refused while another part is being sent.
   * A failure is kept as the part's state, so the part can be sent again.
   */
  send(number = this.status().next): Promise<PartState> {
    if (number === undefined) return Promise.reject(new Error('All parts are sent'));
    const part = this.#parts.find((candidate) => candidate.number === number);
    if (part === undefined) return Promise.reject(new Error(`No part ${String(number)}`));
    if ([...this.#states.values()].includes('sending')) {
      return Promise.reject(new Error('Another part is being sent'));
    }
    this.#states.set(part.number, 'sending');
    // Called before any await, so the share sheet opens from the tap.
    const sharing = this.#share(new File([part.blob], part.fileName, { type: 'application/zip' }));
    return sharing.then(
      (result) => {
        this.#states.set(part.number, result);
        return result;
      },
      () => {
        this.#states.set(part.number, 'failed');
        return 'failed' as const;
      },
    );
  }
}
