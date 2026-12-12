import { describe, expect, it } from 'vitest';
import { frameStats } from './frame-stats.ts';

describe('frameStats', () => {
  it('reports a smooth 60 Hz run as smooth', () => {
    const stats = frameStats(Array.from({ length: 120 }, () => 1000 / 60));
    expect(stats).toEqual({
      frames: 120,
      durationMs: 2000,
      fps: 60,
      medianMs: 16.7,
      p95Ms: 16.7,
      maxMs: 16.7,
      longFrames: 0,
      jankyPct: 0,
    });
  });

  it('counts missed frames and long stalls', () => {
    const deltas = [...Array.from({ length: 18 }, () => 16), 40, 120];
    const stats = frameStats(deltas);
    expect(stats.frames).toBe(20);
    expect(stats.medianMs).toBe(16);
    expect(stats.p95Ms).toBe(40);
    expect(stats.maxMs).toBe(120);
    expect(stats.longFrames).toBe(1);
    expect(stats.jankyPct).toBe(10);
    expect(stats.fps).toBe(Math.round((20 * 1000 * 10) / 448) / 10);
  });

  it('gives zeros for no frames', () => {
    expect(frameStats([])).toMatchObject({ frames: 0, fps: 0, medianMs: 0, maxMs: 0 });
  });
});
