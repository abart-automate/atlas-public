/**
 * Thumbnails: JPEG, 320 px on the longest edge, quality 0.8, upright (DECISIONS › Thumbnails).
 * Photos are scaled from the decoded picture; videos get a poster frame from their first second;
 * audio gets none.
 *
 * @packageDocumentation
 */
import type { DecodedImage, MediaDecoders } from './decoders.ts';

/** Longest edge of a thumbnail, in pixels. */
export const THUMBNAIL_EDGE = 320;

/** JPEG quality of a thumbnail, 0–1. */
export const THUMBNAIL_QUALITY = 0.8;

/**
 * The size of a thumbnail of a `width` × `height` picture: scaled to fit `edge` on its longest
 * side, keeping its shape, never enlarged, never below 1 px.
 */
export function thumbnailSize(
  width: number,
  height: number,
  edge = THUMBNAIL_EDGE,
): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The thumbnail of a decoded picture, or `undefined` when it cannot be drawn. */
export async function thumbnailOf(
  picture: DecodedImage,
  decoders: Pick<MediaDecoders, 'jpeg'>,
): Promise<Blob | undefined> {
  if (picture.width < 1 || picture.height < 1) return undefined;
  const { width, height } = thumbnailSize(picture.width, picture.height);
  return decoders.jpeg(picture, width, height, THUMBNAIL_QUALITY);
}
