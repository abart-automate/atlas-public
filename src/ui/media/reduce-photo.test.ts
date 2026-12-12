import { describe, expect, it } from 'vitest';
import { REDUCED_QUALITY } from '../../domain/index.ts';
import type { DecodedImage, MediaDecoders } from './decoders.ts';
import { reducePhoto } from './reduce-photo.ts';

const encoded = new Blob(['small'], { type: 'image/jpeg' });

function decoders(width: number, height: number, encodeFails = false) {
  const calls: unknown[][] = [];
  let closed = 0;
  const picture: DecodedImage = {
    width,
    height,
    source: {} as CanvasImageSource,
    close: () => {
      closed += 1;
    },
  };
  const fake: Pick<MediaDecoders, 'image' | 'jpeg'> = {
    image: () => Promise.resolve(picture),
    jpeg: (...args) => {
      calls.push(args.slice(1));
      return Promise.resolve(encodeFails ? undefined : encoded);
    },
  };
  return { fake, calls, closed: () => closed };
}

const heic = new Blob(['x'], { type: 'image/heic' });
const jpeg = new Blob(['x'], { type: 'image/jpeg' });

describe('reducePhoto', () => {
  it('scales a large photo to fit the edge, upright, as a JPEG', async () => {
    const { fake, calls, closed } = decoders(3024, 4032);
    expect(await reducePhoto(heic, 2048, fake)).toEqual({
      blob: encoded,
      width: 1536,
      height: 2048,
    });
    expect(calls).toEqual([[1536, 2048, REDUCED_QUALITY]]);
    expect(closed()).toBe(1);
  });

  it('keeps a JPEG that already fits, but re-encodes a small HEIC', async () => {
    const small = decoders(1000, 800);
    expect(await reducePhoto(jpeg, 2048, small.fake)).toBeUndefined();
    expect(small.closed()).toBe(1);
    expect(await reducePhoto(heic, 2048, small.fake)).toEqual({
      blob: encoded,
      width: 1000,
      height: 800,
    });
  });

  it('keeps the original when the photo cannot be decoded or encoded', async () => {
    const none: Pick<MediaDecoders, 'image' | 'jpeg'> = {
      image: () => Promise.resolve(undefined),
      jpeg: () => Promise.resolve(encoded),
    };
    expect(await reducePhoto(heic, 2048, none)).toBeUndefined();
    const failing = decoders(3024, 4032, true);
    expect(await reducePhoto(heic, 2048, failing.fake)).toBeUndefined();
    expect(failing.closed()).toBe(1);
  });
});
