import { describe, expect, it } from 'vitest';
import { heic, jpeg, tiff } from '../../domain/__fixtures__/exif-samples.ts';
import type { DecodedImage, MediaDecoders } from './decoders.ts';
import { deviceOffsetAt, EXIF_HEAD_BYTES, photoExif, prepareMedia } from './prepare-media.ts';

const thumb = new Blob(['thumb'], { type: 'image/jpeg' });

/** Fake decoders that report fixed facts and record what was freed. */
function fakes(overrides: Partial<MediaDecoders> = {}) {
  const closed: string[] = [];
  const picture = (name: string, width: number, height: number): DecodedImage => ({
    width,
    height,
    source: {} as CanvasImageSource,
    close: () => {
      closed.push(name);
    },
  });
  const decoders: MediaDecoders = {
    image: () => Promise.resolve(picture('image', 3024, 4032)),
    video: () =>
      Promise.resolve({
        width: 1920,
        height: 1080,
        durationSec: 31.5,
        frame: picture('frame', 1920, 1080),
      }),
    audio: () => Promise.resolve({ durationSec: 8 }),
    jpeg: () => Promise.resolve(thumb),
    ...overrides,
  };
  return { decoders, closed };
}

const offsetAt = () => '-05:00';

function file(bytes: Uint8Array, name: string, type: string): File {
  return new File([Uint8Array.from(bytes)], name, { type });
}

describe('prepareMedia', () => {
  it('prepares a photo: size, thumbnail, EXIF time with its own offset, and orientation', async () => {
    const { decoders, closed } = fakes();
    const photo = file(
      jpeg(tiff({ orientation: 6, time: '2026:11:30 09:14:03', offset: '+01:00' })),
      'IMG_0001.JPG',
      'image/jpeg',
    );
    const input = await prepareMedia(photo, { decoders, offsetAt });
    expect(input).toEqual({
      file: photo,
      fileName: 'IMG_0001.JPG',
      mime: 'image/jpeg',
      width: 3024,
      height: 4032,
      thumbnail: thumb,
      orientation: 6,
      capturedAt: '2026-11-30T09:14:03+01:00',
    });
    expect(closed).toEqual(['image']);
  });

  it('uses the device offset for an EXIF time recorded without one', async () => {
    const { decoders } = fakes();
    const photo = file(jpeg(tiff({ time: '2026:07:01 12:00:00' })), 'a.jpg', 'image/jpeg');
    expect((await prepareMedia(photo, { decoders, offsetAt })).capturedAt).toBe(
      '2026-07-01T12:00:00-05:00',
    );
  });

  it('still saves a photo the browser cannot decode, without size or thumbnail', async () => {
    const { decoders } = fakes({ image: () => Promise.resolve(undefined) });
    const photo = file(heic(tiff({ orientation: 3 })), 'IMG_0002.HEIC', 'image/heic');
    expect(await prepareMedia(photo, { decoders, offsetAt })).toEqual({
      file: photo,
      fileName: 'IMG_0002.HEIC',
      mime: 'image/heic',
      orientation: 3,
    });
  });

  it('frees the picture even when the thumbnail fails', async () => {
    const { decoders, closed } = fakes({ jpeg: () => Promise.resolve(undefined) });
    const input = await prepareMedia(file(jpeg(undefined), 'b.jpg', 'image/jpeg'), { decoders });
    expect(input).toMatchObject({ width: 3024, height: 4032 });
    expect('thumbnail' in input).toBe(false);
    expect(closed).toEqual(['image']);
  });

  it('prepares a video with its size, length and a poster frame', async () => {
    const { decoders, closed } = fakes();
    const clip = file(Uint8Array.of(0, 0, 0, 0x18), 'walk.mov', 'video/quicktime');
    expect(await prepareMedia(clip, { decoders })).toEqual({
      file: clip,
      fileName: 'walk.mov',
      mime: 'video/quicktime',
      width: 1920,
      height: 1080,
      durationSec: 31.5,
      thumbnail: thumb,
    });
    expect(closed).toEqual(['frame']);
  });

  it('prepares a video the browser cannot open with nothing but its name and type', async () => {
    const { decoders } = fakes({ video: () => Promise.resolve(undefined) });
    const clip = file(Uint8Array.of(1), 'odd.mkv', 'video/x-matroska');
    expect(await prepareMedia(clip, { decoders })).toEqual({
      file: clip,
      fileName: 'odd.mkv',
      mime: 'video/x-matroska',
    });
  });

  it('prepares audio with its length and no thumbnail', async () => {
    const { decoders } = fakes();
    const memo = file(Uint8Array.of(1), 'memo.m4a', 'audio/mp4');
    expect(await prepareMedia(memo, { decoders })).toEqual({
      file: memo,
      fileName: 'memo.m4a',
      mime: 'audio/mp4',
      durationSec: 8,
    });
    const { decoders: silent } = fakes({ audio: () => Promise.resolve(undefined) });
    expect('durationSec' in (await prepareMedia(memo, { decoders: silent }))).toBe(false);
  });

  it('passes other files through for the slot check to refuse, and names a bare Blob', async () => {
    const { decoders } = fakes();
    const pdf = new Blob([Uint8Array.of(1)], { type: 'application/pdf' });
    expect(await prepareMedia(pdf, { decoders })).toEqual({
      file: pdf,
      fileName: 'untitled',
      mime: 'application/pdf',
    });
  });
});

describe('photoExif', () => {
  it('reads a HEIC whose Exif lies past the first bytes from just that slice', async () => {
    const sample = heic(tiff({ orientation: 8, time: '2026:12:01 07:00:00' }), {
      ilocVersion: 1,
      infeVersion: 2,
    });
    // Push the mdat (and so the Exif item) past the head by padding a free box after meta.
    const padded = withPaddingBeforeMdat(sample, EXIF_HEAD_BYTES);
    const facts = await photoExif(new Blob([Uint8Array.from(padded)]));
    expect(facts).toEqual({ orientation: 8, capturedAt: { local: '2026-12-01T07:00:00' } });
  });

  it('gives nothing for a file that cannot be read', async () => {
    const broken = { slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) };
    expect(await photoExif(broken as unknown as Blob)).toEqual({});
  });
});

describe('deviceOffsetAt', () => {
  it('formats the device zone as +HH:MM or -HH:MM', () => {
    expect(deviceOffsetAt('2026-07-01T12:00:00')).toMatch(/^[+-]\d{2}:\d{2}$/);
    expect(deviceOffsetAt('not a time')).toMatch(/^[+-]\d{2}:\d{2}$/);
  });
});

/**
 * `sample` (a HEIC from the fixtures) with `padding` bytes of `free` box inserted before its
 * `mdat`, and the `iloc` offsets moved to match.
 */
function withPaddingBeforeMdat(sample: Uint8Array, padding: number): Uint8Array {
  const view = new DataView(sample.buffer, sample.byteOffset, sample.byteLength);
  let at = 0;
  let mdat = -1;
  while (at + 8 <= sample.length) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...sample.subarray(at + 4, at + 8));
    if (type === 'mdat') {
      mdat = at;
      break;
    }
    at += size;
  }
  if (mdat < 0) throw new Error('no mdat');
  const free = new Uint8Array(padding);
  new DataView(free.buffer).setUint32(0, padding);
  free.set([0x66, 0x72, 0x65, 0x65], 4); // 'free'
  const out = new Uint8Array(sample.length + padding);
  out.set(sample.subarray(0, mdat), 0);
  out.set(free, mdat);
  out.set(sample.subarray(mdat), mdat + padding);
  // Each iloc extent offset (4 bytes) points into mdat: shift those by the padding.
  const outView = new DataView(out.buffer);
  for (let i = 0; i + 4 <= mdat; i++) {
    const type = String.fromCharCode(...out.subarray(i + 4, i + 8));
    if (type !== 'iloc') continue;
    const body = i + 8;
    const version = out[body] ?? 0;
    let p = body + 6;
    const count = outView.getUint16(p);
    p += 2;
    for (let item = 0; item < count; item++) {
      p += 2 + (version >= 1 ? 2 : 0) + 2; // id, method, data reference
      const extents = outView.getUint16(p);
      p += 2;
      for (let e = 0; e < extents; e++) {
        outView.setUint32(p, outView.getUint32(p) + padding);
        p += 8;
      }
    }
  }
  return out;
}
