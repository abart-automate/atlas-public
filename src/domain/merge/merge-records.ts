/**
 * The merge rule (Phase 4 C3; DECISIONS › Import, Equal stamps): field by field, the value with
 * the newer stamp wins. The tombstone (`deleted`) merges like a field (DECISIONS › Tombstone
 * stamp); a media slot's list of IDs is one field. When both sides changed a field with the same
 * stamp and the values differ, it is a tie: the person importing chooses, through `resolve`.
 * Media items merge the same way on their stamped paths (caption, deleted). Pure.
 *
 * @packageDocumentation
 */
import type { MediaItem } from '../media/media-item.ts';
import { MEDIA_ITEM_STAMPED_PATHS } from '../media/media-item.ts';
import { TOMBSTONE_PATH, type RecordEnvelope } from '../record-envelope.ts';
import { valueAtPath } from '../schema/conditions.ts';
import { sameValue, withValueAt } from '../schema/field-change.ts';
import { recordValues, USER_DATA } from '../schema/user-attributes.ts';

/** A field both sides changed at the same moment, to different values. */
export interface MergeTie {
  /** The record or media item. */
  readonly id: string;
  readonly path: string;
  readonly stamp: string;
  readonly local: unknown;
  readonly incoming: unknown;
}

/** Which side of a tie to keep. */
export type TieChoice = 'local' | 'incoming';

/** Chooses a tie's winner: the person importing, through the dry run. */
export type ResolveTie = (tie: MergeTie) => TieChoice;

/** One path whose value the merge changes on this phone. */
export interface MergeChange {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** A merged row, what it changed on this phone, and the ties met on the way. */
export interface Merged<T> {
  readonly row: T;
  readonly changes: readonly MergeChange[];
  readonly ties: readonly MergeTie[];
}

/** What the field-by-field rule reads from a row. */
interface Sides {
  readonly id: string;
  readonly localStamps: Readonly<Record<string, string>>;
  readonly incomingStamps: Readonly<Record<string, string>>;
  readonly localValue: (path: string) => unknown;
  readonly incomingValue: (path: string) => unknown;
}

/**
 * The paths the incoming side wins, with their stamps, and the ties met. A path stamped on one
 * side only goes to that side; one stamped on neither stays as it is here.
 */
function winners(sides: Sides, resolve: ResolveTie) {
  const won = new Map<string, string>();
  const ties: MergeTie[] = [];
  const paths = new Set([...Object.keys(sides.localStamps), ...Object.keys(sides.incomingStamps)]);
  for (const path of [...paths].sort()) {
    const mine = sides.localStamps[path];
    const theirs = sides.incomingStamps[path];
    if (theirs === undefined) continue;
    if (mine === undefined || theirs > mine) {
      won.set(path, theirs);
      continue;
    }
    if (theirs < mine) continue;
    const local = sides.localValue(path);
    const incoming = sides.incomingValue(path);
    if (sameValue(local, incoming)) continue;
    const tie = { id: sides.id, path, stamp: theirs, local, incoming };
    ties.push(tie);
    if (resolve(tie) === 'incoming') won.set(path, theirs);
  }
  return { won, ties };
}

/**
 * Whether `a` comes after `b` by `key`, compared part by part as text. The key must hold every
 * field taken from the row it picks (a time first, then who), so the pick depends only on what
 * the rows read as: then merging in any order gives the same row. ISO times compare as text
 * when written the same way, as every stamp here is.
 */
function after<T>(a: T, b: T, key: (row: T) => readonly string[]): boolean {
  const left = key(a);
  const right = key(b);
  for (const [index, part] of left.entries()) {
    const other = right[index] ?? '';
    if (part !== other) return part > other;
  }
  return false;
}

/** Orders rows by their last save: time, then phone, then person. */
const updateKey = (row: {
  readonly updatedAt: string;
  readonly deviceId: string;
  readonly updatedBy: string;
}) => [row.updatedAt, row.deviceId, row.updatedBy];

/**
 * Merges `incoming` into `local`, the same record on this phone (absent when it is new here).
 * Both must be at the current class version (see C2). The envelope's update fields come from the
 * side updated last; its creation fields from the side created first.
 */
export function mergeRecord(
  local: RecordEnvelope | undefined,
  incoming: RecordEnvelope,
  resolve: ResolveTie,
): Merged<RecordEnvelope> {
  if (local === undefined) return { row: incoming, changes: [], ties: [] };
  const localValues = recordValues(local);
  const incomingValues = recordValues(incoming);
  const read =
    (record: RecordEnvelope, values: Readonly<Record<string, unknown>>) => (path: string) =>
      path === TOMBSTONE_PATH ? record.deleted : valueAtPath(values, path);
  const { won, ties } = winners(
    {
      id: local.id,
      localStamps: local.stamps,
      incomingStamps: incoming.stamps,
      localValue: read(local, localValues),
      incomingValue: read(incoming, incomingValues),
    },
    resolve,
  );
  let values = localValues;
  let deleted = local.deleted;
  const changes: MergeChange[] = [];
  for (const path of won.keys()) {
    const before = read(local, localValues)(path);
    const after = read(incoming, incomingValues)(path);
    if (path === TOMBSTONE_PATH) deleted = incoming.deleted;
    else values = withValueAt(values, path, after);
    if (!sameValue(before, after)) changes.push({ path, before, after });
  }
  const { [USER_DATA]: user, ...data } = values;
  const userData =
    typeof user === 'object' && user !== null && !Array.isArray(user)
      ? (user as Readonly<Record<string, unknown>>)
      : {};
  const updater = after(incoming, local, updateKey) ? incoming : local;
  const creator = after(local, incoming, (row) => [row.createdAt, row.createdBy])
    ? incoming
    : local;
  return {
    row: {
      ...local,
      data,
      userData: { ...userData },
      createdAt: creator.createdAt,
      createdBy: creator.createdBy,
      updatedAt: updater.updatedAt,
      updatedBy: updater.updatedBy,
      deviceId: updater.deviceId,
      stamps: { ...local.stamps, ...Object.fromEntries(won) },
      deleted,
    },
    changes,
    ties,
  };
}

/**
 * Merges an incoming media item into the same item here (absent when new). Only its stamped paths
 * (caption, deleted) change after saving; everything else stays as first saved.
 */
export function mergeMediaItem(
  local: MediaItem | undefined,
  incoming: MediaItem,
  resolve: ResolveTie,
): Merged<MediaItem> {
  if (local === undefined) return { row: incoming, changes: [], ties: [] };
  type Stamped = (typeof MEDIA_ITEM_STAMPED_PATHS)[number];
  const isStamped = (path: string): path is Stamped =>
    (MEDIA_ITEM_STAMPED_PATHS as readonly string[]).includes(path);
  const read = (item: MediaItem) => (path: string) => (isStamped(path) ? item[path] : undefined);
  const { won, ties } = winners(
    {
      id: local.id,
      localStamps: local.stamps,
      incomingStamps: incoming.stamps,
      localValue: read(local),
      incomingValue: read(incoming),
    },
    resolve,
  );
  let row = local;
  const changes: MergeChange[] = [];
  for (const path of won.keys()) {
    if (!isStamped(path)) continue;
    const before = local[path];
    const after = incoming[path];
    row = { ...row, [path]: after };
    if (!sameValue(before, after)) changes.push({ path, before, after });
  }
  const updater = after(incoming, local, updateKey) ? incoming : local;
  return {
    row: {
      ...row,
      updatedAt: updater.updatedAt,
      updatedBy: updater.updatedBy,
      deviceId: updater.deviceId,
      stamps: {
        ...local.stamps,
        ...Object.fromEntries([...won].filter(([path]) => isStamped(path))),
      },
    },
    changes,
    ties,
  };
}
