import { describe, expect, it } from 'vitest';
import { exportEdge, mayExceedEdge, REDUCED_EDGE, resolutionCap } from './export-size.ts';

describe('resolutionCap', () => {
  it('reads a whole number of px from the project field', () => {
    expect(resolutionCap({ resolutionCap: { value: 1600, unit: 'px' } })).toBe(1600);
    expect(resolutionCap({ resolutionCap: { value: 1600.7 } })).toBe(1600);
  });

  it.each([
    {},
    { resolutionCap: null },
    { resolutionCap: 1600 },
    { resolutionCap: {} },
    { resolutionCap: { value: 0 } },
    { resolutionCap: { value: Number.NaN } },
    { resolutionCap: { value: '1600' } },
  ])('gives none for %j', (values) => {
    expect(resolutionCap(values)).toBeUndefined();
  });
});

describe('exportEdge', () => {
  it('takes the smaller of Reduced size and the cap', () => {
    expect(exportEdge(false, undefined)).toBeUndefined();
    expect(exportEdge(true, undefined)).toBe(REDUCED_EDGE);
    expect(exportEdge(false, 4000)).toBe(4000);
    expect(exportEdge(true, 4000)).toBe(REDUCED_EDGE);
    expect(exportEdge(true, 1200)).toBe(1200);
  });
});

describe('mayExceedEdge', () => {
  it('is true for a larger or unknown size', () => {
    expect(mayExceedEdge({ width: 3024, height: 4032 }, 2048)).toBe(true);
    expect(mayExceedEdge({ width: 2048, height: 1536 }, 2048)).toBe(false);
    expect(mayExceedEdge({ width: 100 }, 2048)).toBe(true);
  });
});
