/**
 * A record's media slots and the ID lists they hold. A slot's value is the ordered list of its
 * media item IDs; these helpers work out the new list for an add, remove or move, which is then
 * saved like any field change.
 *
 * @packageDocumentation
 */
import type { MediaSlotField, FieldDefinition } from '../fields/field-definition.ts';
import type { MediaItem } from './media-item.ts';
import { valueAtPath } from '../schema/conditions.ts';
import { walkFields } from '../schema/field-tree.ts';

/** One media slot of a class, at its field path. */
export interface MediaSlot {
  readonly path: string;
  readonly field: MediaSlotField;
}

/** Every media slot in `fields`, in form order (inside groups too). */
export function mediaSlotsOf(fields: readonly FieldDefinition[]): MediaSlot[] {
  const slots: MediaSlot[] = [];
  walkFields(fields, (path, field) => {
    if (field.type === 'mediaSlot') slots.push({ path, field });
  });
  return slots;
}

/** The media IDs in the slot at `path`; an empty or malformed value counts as none. */
export function slotIds(values: Readonly<Record<string, unknown>>, path: string): string[] {
  const value = valueAtPath(values, path);
  if (!Array.isArray(value)) return [];
  return value.filter((id): id is string => typeof id === 'string');
}

/** `ids` with `added` appended in order, skipping any already listed. */
export function withMediaAdded(ids: readonly string[], added: readonly string[]): string[] {
  const next = [...ids];
  for (const id of added) if (!next.includes(id)) next.push(id);
  return next;
}

/** `ids` without `id`. */
export function withMediaRemoved(ids: readonly string[], id: string): string[] {
  return ids.filter((listed) => listed !== id);
}

/**
 * `ids` with `id` moved to position `to`, clamped to the list. An ID not in the list leaves it
 * unchanged.
 */
export function withMediaMoved(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from === -1) return [...ids];
  const rest = withMediaRemoved(ids, id);
  const at = Math.min(Math.max(0, Math.trunc(to)), rest.length);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** What {@link summaryThumbnail} needs to know of a media item. */
export type ThumbnailCandidate = Pick<MediaItem, 'kind' | 'thumbKey' | 'deleted'>;

/**
 * The thumbnail key a record shows in lists: that of the first live image with a thumbnail, in
 * the first media slot that holds one, in slot order (DECISIONS › Summary thumbnail).
 *
 * @param itemOf - the stored item with an ID, or `undefined` when there is none
 */
export function summaryThumbnail(
  fields: readonly FieldDefinition[],
  values: Readonly<Record<string, unknown>>,
  itemOf: (id: string) => ThumbnailCandidate | undefined,
): string | undefined {
  for (const { path } of mediaSlotsOf(fields)) {
    for (const id of slotIds(values, path)) {
      const item = itemOf(id);
      if (item?.kind === 'image' && !item.deleted && item.thumbKey !== undefined) {
        return item.thumbKey;
      }
    }
  }
  return undefined;
}
