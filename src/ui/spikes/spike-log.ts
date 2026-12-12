/**
 * A spike's result rows and current step, kept in `localStorage` as they happen, so a run that
 * crashes or reloads the page (iOS ends a tab that uses too much memory) still shows what it did
 * and how far it got when the page is opened again.
 *
 * @packageDocumentation
 */
import type { ResultRow } from './results-panel.tsx';

/** Where the log is kept: `localStorage`, or a stand-in in tests. */
export type LogStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The step a run had reached, and when. */
export interface LoggedStep {
  readonly step: string;
  readonly at: string;
}

function isRow(value: unknown): value is ResultRow {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (cell) => cell === null || ['string', 'number', 'boolean'].includes(typeof cell),
    )
  );
}

/** A spike's saved log, under `name`. */
export class SpikeLog {
  readonly #rowsKey: string;
  readonly #stepKey: string;
  readonly #storage: LogStorage;

  constructor(name: string, storage: LogStorage = localStorage) {
    this.#rowsKey = `controls-atlas-spike-${name}-rows`;
    this.#stepKey = `controls-atlas-spike-${name}-step`;
    this.#storage = storage;
  }

  /** The saved rows; none when nothing (or nothing readable) is saved. */
  rows(): ResultRow[] {
    try {
      const saved: unknown = JSON.parse(this.#storage.getItem(this.#rowsKey) ?? '[]');
      return Array.isArray(saved) ? saved.filter(isRow) : [];
    } catch {
      return [];
    }
  }

  /** Saves `rows` in place of the saved ones. */
  saveRows(rows: readonly ResultRow[]): void {
    this.#storage.setItem(this.#rowsKey, JSON.stringify(rows));
  }

  /** Marks the step a run is on (`undefined` once it has finished, either way). */
  step(step: string | undefined, at: Date = new Date()): void {
    if (step === undefined) this.#storage.removeItem(this.#stepKey);
    else this.#storage.setItem(this.#stepKey, JSON.stringify({ step, at: at.toISOString() }));
  }

  /**
   * The step a run was on when the page went away without finishing it, cleared once read, or
   * `undefined` when the last run finished.
   */
  takeUnfinished(): LoggedStep | undefined {
    const text = this.#storage.getItem(this.#stepKey);
    this.#storage.removeItem(this.#stepKey);
    if (text === null) return undefined;
    try {
      const saved: unknown = JSON.parse(text);
      if (typeof saved === 'object' && saved !== null && 'step' in saved && 'at' in saved) {
        const { step, at } = saved;
        if (typeof step === 'string' && typeof at === 'string') return { step, at };
      }
    } catch {
      // A damaged marker still means the run did not finish.
    }
    return { step: 'unknown', at: '' };
  }

  /** Forgets the saved rows and step. */
  clear(): void {
    this.#storage.removeItem(this.#rowsKey);
    this.#storage.removeItem(this.#stepKey);
  }
}
