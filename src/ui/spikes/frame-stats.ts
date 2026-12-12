/**
 * Frame timing for the scroll test of the media device check (Phase 3 E2): from the gaps between
 * animation frames, how smooth a scroll was.
 *
 * @packageDocumentation
 */

/** One frame at 60 Hz, in ms. */
export const FRAME_BUDGET_MS = 1000 / 60;

/** A frame this long or longer is a visible stall. */
export const LONG_FRAME_MS = 50;

/** How smooth a run of frames was. */
export interface FrameStats {
  readonly frames: number;
  readonly durationMs: number;
  readonly fps: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  /** Frames of {@link LONG_FRAME_MS} or more. */
  readonly longFrames: number;
  /** Share of frames that missed at least one 60 Hz frame (over 1.5 budgets), in percent. */
  readonly jankyPct: number;
}

/** Rounds to one decimal place. */
const tenth = (n: number) => Math.round(n * 10) / 10;

/** The value at fraction `q` (0–1) of sorted `values` (nearest rank). */
function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[rank] ?? 0;
}

/** Stats for `deltas`, the gaps in ms between consecutive animation frames. */
export function frameStats(deltas: readonly number[]): FrameStats {
  const sorted = [...deltas].sort((a, b) => a - b);
  const durationMs = deltas.reduce((sum, d) => sum + d, 0);
  const janky = deltas.filter((d) => d > FRAME_BUDGET_MS * 1.5).length;
  return {
    frames: deltas.length,
    durationMs: Math.round(durationMs),
    fps: durationMs === 0 ? 0 : tenth((deltas.length * 1000) / durationMs),
    medianMs: tenth(quantile(sorted, 0.5)),
    p95Ms: tenth(quantile(sorted, 0.95)),
    maxMs: tenth(sorted.at(-1) ?? 0),
    longFrames: deltas.filter((d) => d >= LONG_FRAME_MS).length,
    jankyPct: deltas.length === 0 ? 0 : tenth((janky * 100) / deltas.length),
  };
}
