/**
 * A record's media slots and the ID lists they hold. A slot's value is the ordered list of its
 * media item IDs; these helpers work out the new list for an add, remove or move, which is then
 * saved like any field change.
 *
 * @packageDocumentation
 */
import type { MediaSlotField, FieldDefinition } from '../fields/field-definition.ts';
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
