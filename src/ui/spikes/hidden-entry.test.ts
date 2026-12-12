import { describe, expect, it } from 'vitest';
import { countTap, HIDDEN_ENTRY_TAPS, HIDDEN_ENTRY_WINDOW_MS } from './hidden-entry.ts';

/** Taps at each time in `times`, returning whether the last one opened the checks. */
function tapAt(times: readonly number[]): boolean[] {
  let taps: readonly number[] = [];
  return times.map((now) => {
    const result = countTap(taps, now);
    taps = result.taps;
    return result.open;
  });
}

describe('countTap', () => {
  it('opens on the fifth quick tap', () => {
    expect(tapAt([0, 200, 400, 600, 800])).toEqual([false, false, false, false, true]);
  });

  it('needs every tap within the window', () => {
    const slow = HIDDEN_ENTRY_WINDOW_MS / (HIDDEN_ENTRY_TAPS - 2);
    const times = Array.from({ length: HIDDEN_ENTRY_TAPS + 3 }, (_, index) => index * slow);
    expect(tapAt(times).some(Boolean)).toBe(false);
  });

  it('starts again from none after opening', () => {
    expect(tapAt([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('drops taps older than the window', () => {
    const late = HIDDEN_ENTRY_WINDOW_MS + 10;
    expect(tapAt([0, late, late + 1, late + 2, late + 3])).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(tapAt([0, late, late + 1, late + 2, late + 3, late + 4]).at(-1)).toBe(true);
  });
});
