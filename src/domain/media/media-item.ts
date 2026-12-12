/**
 * Media items: one photo, video or audio clip in a record's media slot. Each is its own row in a
 * media store, not part of the record; the slot's value is the ordered list of item IDs. The
 * original file is a separate blob (`blobKey`), kept byte for byte, with an optional thumbnail.
 *
 * @packageDocumentation
 */
import { z } from 'zod';
import { MEDIA_KINDS } from '../fields/field-definition.ts';
import { mediaKindOf, slotAccepts } from '../fields/media-kinds.ts';
import { isoTimeSchema } from '../record-envelope.ts';
import { findField } from '../schema/field-tree.ts';
import type { FieldDefinition } from '../fields/field-definition.ts';
import type { RecordIssue } from '../validation/validate-record.ts';

/** The paths of a media item that can change after it is saved, and so carry stamps for merge. */
export const MEDIA_ITEM_STAMPED_PATHS = ['caption', 'deleted'] as const;

/** EXIF orientation, 1 (upright) to 8; read from the photo for its thumbnail. */
const orientation = z.int().min(1).max(8);

/**
 * Checks a stored media item. Strict like the record envelope, so data from a newer version is
 * refused rather than silently trimmed. Whether the slot accepts it is checked separately, by
 * {@link mediaItemIssues}, since that needs the class definition.
 */
export const mediaItemSchema = z.strictObject({
  /** Item ID (UUIDv7). */
  id: z.string().min(1),
  projectId: z.string().min(1),
  /** The record whose slot lists this item. */
  recordId: z.string().min(1),
  /** Path of the media slot, such as `partNumberPhoto` or `otherMedia`. */
  slotPath: z.string().min(1),
  kind: z.enum(MEDIA_KINDS),
  /** MIME type as the browser reported it, such as `image/heic`. */
  mime: z.string().min(1),
  /** The file's own name, kept from import or capture. */
  fileName: z.string(),
  /** Size of the original in bytes. */
  bytes: z.int().nonnegative(),
  /** Pixel size of a photo or video, when the browser could read it. */
  width: z.int().positive().exactOptional(),
  height: z.int().positive().exactOptional(),
  /** Length of a video or audio clip in seconds, when known. */
  durationSec: z.number().nonnegative().exactOptional(),
  orientation: orientation.exactOptional(),
  /** When it was taken: the photo's EXIF time if it has one, else when the file arrived. */
  capturedAt: isoTimeSchema,
  /** User name of whoever took or imported it. */
  capturedBy: z.string(),
  caption: z.string(),
  /** Key of the original file in the blob store. */
  blobKey: z.string().min(1),
  /** Key of the thumbnail in the blob store; absent for audio or when none could be made. */
  thumbKey: z.string().min(1).exactOptional(),
  createdAt: isoTimeSchema,
  updatedAt: isoTimeSchema,
  updatedBy: z.string(),
  /** Random ID of the install that last wrote the item. */
  deviceId: z.string().min(1),
  /** Path → time of its last change, for merge; see {@link MEDIA_ITEM_STAMPED_PATHS}. */
  stamps: z.record(z.string(), isoTimeSchema),
  /** Tombstone: a removed item is kept, with its blob, so undo and merge can see it. */
  deleted: z.boolean(),
});

/** One stored photo, video or audio clip. */
export type MediaItem = z.infer<typeof mediaItemSchema>;

/**
 * Problems that stop `item` being stored in a record of the class with `fields`: its slot must be
 * a media slot that accepts its MIME type, and its kind must match that type.
 */
export function mediaItemIssues(
  fields: readonly FieldDefinition[],
  item: Pick<MediaItem, 'slotPath' | 'kind' | 'mime'>,
): RecordIssue[] {
  const slot = findField(fields, item.slotPath);
  const path = item.slotPath;
  if (slot?.type !== 'mediaSlot') return [{ path, message: 'Not a media slot' }];
  if (mediaKindOf(item.mime) !== item.kind) {
    return [{ path, message: `Kind ${item.kind} does not match the file type ${item.mime}` }];
  }
  if (!slotAccepts(slot, item.mime)) {
    return [{ path, message: `This slot does not accept ${item.kind}` }];
  }
  return [];
}

// ANDROID-RISK: R-05 (Chrome keeps the camera's original video, so these come within seconds).
/** A video past this size gets a warning (DECISIONS › Video; kept after spike C4 on iPhone). */
export const VIDEO_WARNING_BYTES = 50_000_000;

/** The recommended largest video clip; past it the warning is stronger, never a block. */
export const VIDEO_LIMIT_BYTES = 100_000_000;

/**
 * Size warnings for a media item, checked after capture: a video over 50 MB, more strongly over
 * the recommended 100 MB. Never errors: the clip is already saved.
 */
export function mediaSizeWarnings(
  item: Pick<MediaItem, 'slotPath' | 'kind' | 'bytes'>,
): RecordIssue[] {
  if (item.kind !== 'video') return [];
  const path = item.slotPath;
  if (item.bytes > VIDEO_LIMIT_BYTES) {
    return [
      { path, message: 'Video is over the recommended 100 MB; a shorter clip exports more easily' },
    ];
  }
  if (item.bytes > VIDEO_WARNING_BYTES) return [{ path, message: 'Video is over 50 MB' }];
  return [];
}
