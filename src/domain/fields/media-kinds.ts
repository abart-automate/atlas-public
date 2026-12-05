/**
 * Which media a media slot accepts, judged from a file's MIME type.
 *
 * @packageDocumentation
 */
import { MEDIA_KINDS, type MediaKind, type MediaSlotField } from './field-definition.ts';

/** The media kind of a MIME type such as `image/heic`, or `undefined` for anything else. */
export function mediaKindOf(mime: string): MediaKind | undefined {
  const major = mime.split('/', 1)[0]?.trim().toLowerCase();
  return MEDIA_KINDS.find((kind) => kind === major);
}

/** Whether `slot` accepts a file of type `mime`. */
export function slotAccepts(slot: MediaSlotField, mime: string): boolean {
  const kind = mediaKindOf(mime);
  return kind !== undefined && slot.accepts.includes(kind);
}
