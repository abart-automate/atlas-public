/**
 * The hidden way into the device checks from the installed app, which has no address bar to type
 * `#/spike/` into: tap the More page's title five times within three seconds
 * (DECISIONS › Device checks in the installed app).
 *
 * @packageDocumentation
 */
import { useCallback, useRef } from 'react';
import { spikeHref } from './spike-route.ts';

/** Taps needed to open the device checks. */
export const HIDDEN_ENTRY_TAPS = 5;

/** Time the taps must fall within, in milliseconds. */
export const HIDDEN_ENTRY_WINDOW_MS = 3_000;

/** The taps still counting after a tap at `now`, and whether they open the checks. */
export interface TapCount {
  readonly taps: readonly number[];
  readonly open: boolean;
}

/**
 * Adds a tap at `now` (milliseconds) to the earlier `taps`, dropping those older than the window.
 * Opens once enough taps fall within it, and then starts counting again from none.
 */
export function countTap(
  taps: readonly number[],
  now: number,
  needed = HIDDEN_ENTRY_TAPS,
  withinMs = HIDDEN_ENTRY_WINDOW_MS,
): TapCount {
  const recent = [...taps.filter((at) => now - at < withinMs), now];
  return recent.length >= needed ? { taps: [], open: true } : { taps: recent, open: false };
}

/** A tap handler that opens the device check list after {@link HIDDEN_ENTRY_TAPS} quick taps. */
export function useHiddenEntry(): () => void {
  const taps = useRef<readonly number[]>([]);
  return useCallback(() => {
    const result = countTap(taps.current, Date.now());
    taps.current = result.taps;
    if (result.open) window.location.hash = spikeHref();
  }, []);
}
