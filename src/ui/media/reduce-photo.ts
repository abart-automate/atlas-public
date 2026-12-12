/**
 * The browser's photo encoder for "Reduced size" exports and the project's resolution cap
 * (DECISIONS › Reduced size): decodes the photo upright, scales it to fit the edge, and encodes a
 * JPEG at `REDUCED_QUALITY`. A photo that already fits and is a JPEG, or that the browser cannot
 * decode (HEIC in Chrome), is left as it is.
 *
 * @packageDocumentation
 */
import { REDUCED_QUALITY } from '../../domain/index.ts';
import type { PhotoReducer, ReducedPhoto } from '../../io/index.ts';
import { BROWSER_DECODERS, type MediaDecoders } from './decoders.ts';
import { thumbnailSize } from './thumbnail.ts';

/** Re-encodes `blob` to fit `edge` px on its longest side, or `undefined` to keep it. */
export async function reducePhoto(
  blob: Blob,
  edge: number,
  decoders: Pick<MediaDecoders, 'image' | 'jpeg'> = BROWSER_DECODERS,
): Promise<ReducedPhoto | undefined> {
  const picture = await decoders.image(blob);
  if (picture === undefined) return undefined;
  try {
    const fits = Math.max(picture.width, picture.height) <= edge;
    if (fits && blob.type === 'image/jpeg') return undefined;
    const { width, height } = thumbnailSize(picture.width, picture.height, edge);
    const encoded = await decoders.jpeg(picture, width, height, REDUCED_QUALITY);
    return encoded === undefined ? undefined : { blob: encoded, width, height };
  } finally {
    picture.close();
  }
}

/** {@link reducePhoto} with the browser's decoders, as the export takes it. */
export const browserPhotoReducer: PhotoReducer = (blob, edge) => reducePhoto(blob, edge);
