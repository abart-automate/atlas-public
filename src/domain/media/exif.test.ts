import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { heic, jpeg, tiff } from '../__fixtures__/exif-samples.ts';
import { exifRange, exifTimeToIso, readExif, readExifBlock } from './exif.ts';

const facts = { orientation: 6, time: '2026:12:11 09:14:03', offset: '+01:00' };
const expected = { orientation: 6, capturedAt: { local: '2026-12-11T09:14:03', offset: '+01:00' } };

describe('readExif on JPEG', () => {
  it.each([
    ['big-endian', false],
    ['little-endian', true],
  ])('reads orientation, capture time and offset (%s)', (_name, little) => {
    expect(readExif(jpeg(tiff(facts, little)))).toEqual(expected);
  });

  it('reads a capture time without an offset', () => {
    expect(readExif(jpeg(tiff({ time: '2026:12:11 09:14:03' })))).toEqual({
      capturedAt: { local: '2026-12-11T09:14:03' },
    });
  });

  it('gives nothing for a JPEG without EXIF', () => {
    expect(readExif(jpeg(undefined))).toEqual({});
  });

  it.each([
    ['an orientation of 0', { orientation: 0 }],
    ['an orientation of 9', { orientation: 9 }],
    ['an impossible date', { time: '2026:02:30 09:14:03' }],
    ['an impossible hour', { time: '2026:12:11 25:00:00' }],
    ['a blank date', { time: '0000:00:00 00:00:00' }],
    ['a date in the wrong form', { time: '2026-12-11 09:14:03' }],
  ])('ignores %s', (_name, bad) => {
    expect(readExif(jpeg(tiff(bad)))).toEqual({});
  });

  it('keeps the time but drops an offset that is not valid', () => {
    expect(readExif(jpeg(tiff({ ...facts, offset: '+15:00' })))).toEqual({
      orientation: 6,
      capturedAt: { local: '2026-12-11T09:14:03' },
    });
  });

  it('reads only the first bytes it is given and gives nothing when EXIF is cut off', () => {
    const file = jpeg(tiff(facts));
    expect(readExif(file.subarray(0, 30))).toEqual({});
  });
});

describe('readExif on HEIC', () => {
  it.each([
    ['iloc v0, infe v2', { ilocVersion: 0, infeVersion: 2 }],
    ['iloc v1, infe v3', { ilocVersion: 1, infeVersion: 3 }],
  ])('finds the Exif item through meta (%s)', (_name, layout) => {
    expect(readExif(heic(tiff(facts, true), layout))).toEqual(expected);
  });

  it('says where the Exif lies when it is past the bytes given', () => {
    const file = heic(tiff(facts));
    const range = exifRange(file.subarray(0, file.length - 10));
    expect(range).toBeDefined();
    if (range === undefined) return;
    expect(readExif(file.subarray(0, range.start))).toEqual({});
    expect(readExifBlock(file.subarray(range.start, range.start + range.length))).toEqual(expected);
  });

  it('has no range for a JPEG or for bytes that are not HEIC', () => {
    expect(exifRange(jpeg(tiff(facts)))).toBeUndefined();
    expect(exifRange(new TextEncoder().encode('not a photo at all'))).toBeUndefined();
  });
});

describe('robustness', () => {
  it('never throws on random bytes, nor on a cut or corrupted sample', () => {
    const samples = [jpeg(tiff(facts)), jpeg(tiff(facts, true)), heic(tiff(facts))];
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 300 }),
        fc.constantFrom(...samples),
        fc.nat(),
        fc.nat(),
        fc.integer({ min: 0, max: 255 }),
        (random, sample, cut, at, value) => {
          expect(() => readExif(random)).not.toThrow();
          expect(() => readExif(Uint8Array.of(0xff, 0xd8, ...random))).not.toThrow();
          const corrupt = Uint8Array.from(sample);
          corrupt[at % corrupt.length] = value;
          expect(() => readExif(corrupt.subarray(0, cut % (corrupt.length + 1)))).not.toThrow();
          expect(() => exifRange(corrupt)).not.toThrow();
          expect(() => readExifBlock(random)).not.toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('exifTimeToIso', () => {
  it('uses the photo offset, else the fallback', () => {
    expect(exifTimeToIso({ local: '2026-12-11T09:14:03', offset: '+01:00' }, '-05:00')).toBe(
      '2026-12-11T09:14:03+01:00',
    );
    expect(exifTimeToIso({ local: '2026-12-11T09:14:03' }, '-05:00')).toBe(
      '2026-12-11T09:14:03-05:00',
    );
  });
});
