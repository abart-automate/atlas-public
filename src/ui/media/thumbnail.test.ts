import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DecodedImage } from './decoders.ts';
import { THUMBNAIL_EDGE, THUMBNAIL_QUALITY, thumbnailOf, thumbnailSize } from './thumbnail.ts';

describe('thumbnailSize', () => {
  it('fits the longest edge to 320 px, keeping the shape', () => {
    expect(thumbnailSize(4032, 3024)).toEqual({ width: 320, height: 240 });
    expect(thumbnailSize(3024, 4032)).toEqual({ width: 240, height: 320 });
    expect(thumbnailSize(1920, 1080)).toEqual({ width: 320, height: 180 });
  });

  it('never enlarges a small picture, and never goes below 1 px', () => {
    expect(thumbnailSize(100, 50)).toEqual({ width: 100, height: 50 });
    expect(thumbnailSize(10_000, 1)).toEqual({ width: 320, height: 1 });
  });

  it('always fits within the edge with the shape nearly kept', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20_000 }),
        fc.integer({ min: 1, max: 20_000 }),
        (w, h) => {
          const size = thumbnailSize(w, h);
          expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(
            Math.max(THUMBNAIL_EDGE, 1),
          );
          expect(Math.max(size.width, size.height)).toBe(Math.min(Math.max(w, h), THUMBNAIL_EDGE));
        },
      ),
    );
  });
});

describe('thumbnailOf', () => {
  const picture = (width: number, height: number): DecodedImage => ({
    width,
    height,
    source: {} as CanvasImageSource,
    close: () => undefined,
  });

  it('asks for a JPEG at the thumbnail size and quality', async () => {
    const calls: unknown[] = [];
    const blob = new Blob(['x']);
    const result = await thumbnailOf(picture(4032, 3024), {
      jpeg: (_picture, width, height, quality) => {
        calls.push([width, height, quality]);
        return Promise.resolve(blob);
      },
    });
    expect(result).toBe(blob);
    expect(calls).toEqual([[320, 240, THUMBNAIL_QUALITY]]);
  });

  it('gives none for a picture with no size', async () => {
    const jpeg = () => Promise.resolve(new Blob(['x']));
    expect(await thumbnailOf(picture(0, 10), { jpeg })).toBeUndefined();
  });
});
