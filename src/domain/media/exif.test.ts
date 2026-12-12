import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { exifRange, exifTimeToIso, readExif, readExifBlock } from './exif.ts';

/** One IFD entry to write: a SHORT, a LONG or an ASCII value. */
type Entry =
  { tag: number; short: number } | { tag: number; long: number } | { tag: number; ascii: string };

/** Byte writer for the sample files below. */
class Bytes {
  readonly data: number[] = [];
  private readonly little: boolean;
  constructor(little = false) {
    this.little = little;
  }
  u8(...values: number[]): this {
    this.data.push(...values);
    return this;
  }
  u16(value: number): this {
    const pair = [(value >> 8) & 0xff, value & 0xff];
    return this.u8(...(this.little ? pair.reverse() : pair));
  }
  u32(value: number): this {
    const quad = [(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
    return this.u8(...(this.little ? quad.reverse() : quad));
  }
  text(value: string): this {
    return this.u8(...Array.from(value, (c) => c.charCodeAt(0)));
  }
  get length(): number {
    return this.data.length;
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.data);
  }
}

/**
 * TIFF data with IFD0 (orientation) and an Exif IFD (capture time and offset), in either byte
 * order. Long ASCII values go in a data area after the directories, as cameras write them.
 */
function tiff(
  { orientation, time, offset }: { orientation?: number; time?: string; offset?: string },
  little = false,
): Uint8Array {
  const ifd0: Entry[] = [];
  const exif: Entry[] = [];
  if (orientation !== undefined) ifd0.push({ tag: 0x0112, short: orientation });
  if (time !== undefined) exif.push({ tag: 0x9003, ascii: `${time}\0` });
  if (offset !== undefined) exif.push({ tag: 0x9011, ascii: `${offset}\0` });
  if (exif.length > 0) ifd0.push({ tag: 0x8769, long: 0 }); // patched below
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + ifd0.length * 12 + 4;
  let dataAt = exifAt + 2 + exif.length * 12 + 4;
  const data: string[] = [];

  const out = new Bytes(little)
    .text(little ? 'II' : 'MM')
    .u16(42)
    .u32(ifd0At);
  const write = (list: Entry[]) => {
    out.u16(list.length);
    for (const entry of list) {
      out.u16(entry.tag);
      if ('short' in entry) out.u16(3).u32(1).u16(entry.short).u16(0);
      else if ('long' in entry)
        out
          .u16(4)
          .u32(1)
          .u32(entry.tag === 0x8769 ? exifAt : entry.long);
      else if (entry.ascii.length <= 4)
        out.u16(2).u32(entry.ascii.length).text(entry.ascii.padEnd(4, '\0'));
      else {
        out.u16(2).u32(entry.ascii.length).u32(dataAt);
        dataAt += entry.ascii.length;
        data.push(entry.ascii);
      }
    }
    out.u32(0); // next IFD
  };
  write(ifd0);
  write(exif);
  for (const value of data) out.text(value);
  return out.bytes();
}

/** A JPEG: SOI, an APP0 segment, APP1 Exif, then the start of image data. */
function jpeg(tiffData: Uint8Array | undefined): Uint8Array {
  const out = new Bytes().u8(0xff, 0xd8);
  out.u8(0xff, 0xe0).u16(16).text('JFIF\0').u8(1, 1, 0, 0, 1, 0, 1, 0, 0);
  if (tiffData !== undefined) {
    out
      .u8(0xff, 0xe1)
      .u16(2 + 6 + tiffData.length)
      .text('Exif\0\0')
      .u8(...tiffData);
  }
  out.u8(0xff, 0xda).u16(2).u8(0x12, 0x34);
  return out.bytes();
}

function box(type: string, ...content: Uint8Array[]): Uint8Array {
  const length = content.reduce((sum, part) => sum + part.length, 0);
  const out = new Bytes().u32(8 + length).text(type);
  for (const part of content) out.u8(...part);
  return out.bytes();
}

function fullBox(type: string, version: number, ...content: Uint8Array[]): Uint8Array {
  return box(type, Uint8Array.of(version, 0, 0, 0), ...content);
}

/**
 * A HEIC: `ftyp`, `meta` (with `iinf` naming item 2 as Exif and `iloc` giving its offset), then
 * `mdat` holding a dummy image item and the Exif item (`Exif\0\0` + TIFF, after a 4-byte offset).
 */
function heic(tiffData: Uint8Array, { ilocVersion = 0, infeVersion = 2 } = {}): Uint8Array {
  const exifItem = new Bytes()
    .u32(6)
    .text('Exif\0\0')
    .u8(...tiffData)
    .bytes();
  const infe = (id: number, type: string) => {
    const body = new Bytes();
    if (infeVersion >= 3) body.u32(id);
    else body.u16(id);
    return fullBox('infe', infeVersion, body.u16(0).text(type).u8(0).bytes());
  };
  const iinf = fullBox('iinf', 0, new Bytes().u16(2).bytes(), infe(1, 'hvc1'), infe(2, 'Exif'));
  const ftyp = box('ftyp', new Bytes().text('heic').u32(0).text('mif1heic').bytes());

  // iloc entries need the final mdat offset: build once to measure, then again with offsets.
  const build = (mdatStart: number) => {
    const iloc = new Bytes().u8(0x44, 0x00); // offset size 4, length size 4, base 0, index 0
    iloc.u16(2);
    const items: [number, number, number][] = [
      [1, mdatStart + 8, 4],
      [2, mdatStart + 8 + 4, exifItem.length],
    ];
    for (const [id, offset, length] of items) {
      iloc.u16(id);
      if (ilocVersion >= 1) iloc.u16(0); // construction method 0
      iloc.u16(0).u16(1).u32(offset).u32(length);
    }
    const meta = fullBox('meta', 0, iinf, fullBox('iloc', ilocVersion, iloc.bytes()));
    const mdat = box('mdat', Uint8Array.of(0xde, 0xad, 0xbe, 0xef), exifItem);
    return Uint8Array.from([...ftyp, ...meta, ...mdat]);
  };
  const first = build(0);
  return build(first.length - (8 + 4 + exifItem.length));
}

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
