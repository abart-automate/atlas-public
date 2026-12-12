/**
 * Prepares a file for saving: reads its EXIF capture time and orientation (photos), makes its
 * thumbnail, and reads its pixel size or length, all before the save's transaction (browser work
 * cannot run inside one). Anything that cannot be read is left out rather than failing: the file
 * always saves (DECISIONS › Saving).
 *
 * @packageDocumentation
 */
import {
  exifRange,
  exifTimeToIso,
  mediaKindOf,
  readExif,
  readExifBlock,
  type ExifFacts,
} from '../../domain/index.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import { BROWSER_DECODERS, type DecodedImage, type MediaDecoders } from './decoders.ts';
import { thumbnailOf } from './thumbnail.ts';

/** How much of a photo is read for its EXIF: enough for a JPEG's or a HEIC's `meta` box. */
export const EXIF_HEAD_BYTES = 256 * 1024;

/** The largest HEIC Exif item read from further into the file. */
const MAX_EXIF_BYTES = 1024 * 1024;

/** Options for {@link prepareMedia}; the defaults are the browser's. */
export interface PrepareOptions {
  readonly decoders?: MediaDecoders;
  /** The UTC offset (`+HH:MM`) at a local time, for EXIF times recorded without one. */
  readonly offsetAt?: (local: string) => string;
}

/** A file's name: its own when it is a `File`, else a stand-in. */
function nameOf(file: Blob): string {
  return file instanceof File && file.name !== '' ? file.name : 'untitled';
}

/**
 * The device's UTC offset at local time `local` (`YYYY-MM-DDTHH:MM:SS`), as `+HH:MM`: the zone
 * the phone is in, at that date (so summer time is right).
 */
export function deviceOffsetAt(local: string): string {
  const minutes = -new Date(local).getTimezoneOffset();
  const safe = Number.isFinite(minutes) ? minutes : -new Date().getTimezoneOffset();
  const sign = safe < 0 ? '-' : '+';
  const abs = Math.abs(safe);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** The EXIF facts of a photo: from its first bytes, or for a HEIC, from where its Exif lies. */
export async function photoExif(file: Blob): Promise<ExifFacts> {
  try {
    const head = new Uint8Array(await file.slice(0, EXIF_HEAD_BYTES).arrayBuffer());
    const facts = readExif(head);
    if (facts.capturedAt !== undefined || facts.orientation !== undefined) return facts;
    const range = exifRange(head);
    if (range === undefined || range.start + range.length <= head.length) return facts;
    if (range.length > MAX_EXIF_BYTES) return facts;
    const block = file.slice(range.start, range.start + range.length);
    return readExifBlock(new Uint8Array(await block.arrayBuffer()));
  } catch {
    return {};
  }
}

/** Width, height and thumbnail from a decoded picture, which is then freed. */
async function fromPicture(
  picture: DecodedImage,
  decoders: MediaDecoders,
): Promise<Pick<MediaInput, 'width' | 'height' | 'thumbnail'>> {
  try {
    const thumbnail = await thumbnailOf(picture, decoders);
    return {
      width: picture.width,
      height: picture.height,
      ...(thumbnail === undefined ? {} : { thumbnail }),
    };
  } finally {
    picture.close();
  }
}

/**
 * `file` ready for `repository.media.add`: name, type, thumbnail, size or length, EXIF capture
 * time and orientation. Never fails on content the browser cannot read.
 */
export async function prepareMedia(file: Blob, options: PrepareOptions = {}): Promise<MediaInput> {
  const { decoders = BROWSER_DECODERS, offsetAt = deviceOffsetAt } = options;
  const base: MediaInput = { file, fileName: nameOf(file), mime: file.type };
  const kind = mediaKindOf(file.type);
  if (kind === 'image') {
    const [exif, picture] = await Promise.all([photoExif(file), decoders.image(file)]);
    const facts = picture === undefined ? {} : await fromPicture(picture, decoders);
    const time = exif.capturedAt;
    return {
      ...base,
      ...facts,
      ...(exif.orientation === undefined ? {} : { orientation: exif.orientation }),
      ...(time === undefined ? {} : { capturedAt: exifTimeToIso(time, offsetAt(time.local)) }),
    };
  }
  if (kind === 'video') {
    const video = await decoders.video(file);
    const { frame, ...sizes } = video ?? {};
    const poster = frame === undefined ? {} : await fromPicture(frame, decoders);
    return {
      ...base,
      ...sizes,
      ...('thumbnail' in poster ? { thumbnail: poster.thumbnail } : {}),
    };
  }
  if (kind === 'audio') {
    const audio = await decoders.audio(file);
    return {
      ...base,
      ...(audio?.durationSec === undefined ? {} : { durationSec: audio.durationSec }),
    };
  }
  return base;
}
