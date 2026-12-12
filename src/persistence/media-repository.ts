/**
 * The media repository: photos, video and audio in records' media slots. Each file is saved the
 * moment it arrives (DECISIONS › Saving), in its own transaction: its original blob, its
 * thumbnail, its media item row and its slot's new ID list, as one undo step. A crash mid-batch
 * loses at most the file in flight.
 *
 * Making the thumbnail, reading EXIF and probing size or duration take browser work that cannot
 * run inside an IndexedDB transaction, so they happen first and arrive here as {@link MediaInput}.
 *
 * @packageDocumentation
 */
import {
  mediaItemIssues,
  mediaItemSchema,
  mediaKindOf,
  mediaSizeWarnings,
  mediaSlotsOf,
  slotIds,
  TOMBSTONE_PATH,
  withMediaAdded,
  withMediaMoved,
  withMediaRemoved,
  type RecordIssue,
} from '../domain/index.ts';
import type { MediaRow } from './database.ts';
import type { Session } from './session.ts';
import type { MediaWriter, RepositoryContext, SaveResult } from './record-repository.ts';

/** One file to add, with what was learned about it before saving. */
export interface MediaInput {
  /** The original file, stored byte for byte. */
  readonly file: Blob;
  /** The file's own name (from import or capture). */
  readonly fileName: string;
  /** Its MIME type; `file.type` when not given. */
  readonly mime?: string;
  /** The thumbnail, when one could be made (none for audio). */
  readonly thumbnail?: Blob;
  readonly width?: number;
  readonly height?: number;
  readonly durationSec?: number;
  readonly orientation?: number;
  /** When it was taken (from EXIF); the save time when not known. */
  readonly capturedAt?: string;
}

/** The outcome of adding a file: the new item and record, or why it was refused. */
export type MediaAddResult =
  | {
      readonly ok: true;
      readonly item: MediaRow;
      readonly record: Extract<SaveResult, { ok: true }>['record'];
      readonly warnings: readonly RecordIssue[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly RecordIssue[];
      readonly warnings: readonly RecordIssue[];
    };

/**
 * A break between records' media slots and the media store, found by {@link MediaRepository.check}:
 * - `missingItem`: a slot lists an ID with no media row;
 * - `removedListed`: a slot lists a tombstoned item;
 * - `unlisted`: a live item that its record's slot does not list (or whose record is gone or
 *   deleted);
 * - `missingBlob`: a live item whose original or thumbnail is not in the blob store.
 */
export interface MediaProblem {
  readonly problem: 'missingItem' | 'removedListed' | 'unlisted' | 'missingBlob';
  readonly mediaId: string;
  readonly recordId: string;
  readonly slotPath: string;
}

/**
 * Adds media to records' slots. Get it from `RecordRepository.media`: it writes through the
 * record repository's field change, so history, stamps, validation, completion and derived
 * stores follow as for any edit.
 */
export class MediaRepository {
  readonly #context: RepositoryContext;
  readonly #writer: MediaWriter;

  /** Made by the record repository, which lends its media-carrying writes. */
  constructor(context: RepositoryContext, writer: MediaWriter) {
    this.#context = context;
    this.#writer = writer;
  }

  /**
   * Saves `input` into the media slot at `slotPath` of record `recordId`, appended to the slot's
   * list, in one transaction and one undo step. Undo unlists and tombstones the item (its blobs
   * stay, so redo restores it). Refused when the slot does not accept the file's type.
   */
  async add(recordId: string, slotPath: string, input: MediaInput): Promise<MediaAddResult> {
    const { session } = this.#context;
    const id = session.newId();
    const blobKey = session.newId();
    const thumbKey = input.thumbnail === undefined ? undefined : session.newId();
    const mime = input.mime ?? input.file.type;
    let item: MediaRow | undefined;

    const result = await this.#writer.edit({
      recordId,
      path: slotPath,
      value: (values) => withMediaAdded(slotIds(values, slotPath), [id]),
      media: (row, definition) => {
        const kind = mediaKindOf(mime);
        if (kind === undefined) {
          return [{ path: slotPath, message: `Not a photo, video or audio file (${mime})` }];
        }
        const issues = mediaItemIssues(definition.fields, { slotPath, kind, mime });
        if (issues.length > 0) return issues;
        const at = session.now();
        const parsed = mediaItemSchema.safeParse({
          id,
          projectId: row.projectId,
          recordId,
          slotPath,
          kind,
          mime,
          fileName: input.fileName,
          bytes: input.file.size,
          ...optionalFacts(input),
          capturedAt: input.capturedAt ?? at,
          capturedBy: session.userName,
          caption: '',
          blobKey,
          ...(thumbKey === undefined ? {} : { thumbKey }),
          createdAt: at,
          updatedAt: at,
          updatedBy: session.userName,
          deviceId: session.deviceId,
          stamps: {},
          deleted: false,
        });
        if (!parsed.success) {
          return parsed.error.issues.map((issue) => ({
            path: slotPath,
            message: `${issue.path.join('.')}: ${issue.message}`,
          }));
        }
        item = parsed.data;
        return {
          media: [item],
          blobs: [
            { key: blobKey, blob: input.file },
            ...(thumbKey === undefined || input.thumbnail === undefined
              ? []
              : [{ key: thumbKey, blob: input.thumbnail }]),
          ],
          changes: [
            { store: 'media', recordId: id, path: TOMBSTONE_PATH, before: true, after: false },
          ],
        };
      },
    });
    if (!result.ok) return result;
    if (item === undefined) throw new Error('The slot already listed the new item');
    const warnings = [...mediaSizeWarnings(item), ...result.warnings];
    return { ok: true, item, record: result.record, warnings };
  }

  /**
   * Takes media item `id` off its slot and tombstones it, in one undo step. Its blobs stay, so
   * undo restores it; they go only with merge-safe compaction (DECISIONS › Removing media).
   */
  async remove(id: string): Promise<SaveResult> {
    const { session } = this.#context;
    const item = await this.#live(id);
    return this.#writer.edit({
      recordId: item.recordId,
      path: item.slotPath,
      value: (values) => withMediaRemoved(slotIds(values, item.slotPath), id),
      media: async () => {
        const current = await this.#live(id);
        const at = session.now();
        return {
          media: [{ ...touchedMedia(current, session, at, TOMBSTONE_PATH), deleted: true }],
          blobs: [],
          changes: [
            { store: 'media', recordId: id, path: TOMBSTONE_PATH, before: false, after: true },
          ],
        };
      },
    });
  }

  /** Moves media item `id` to position `to` in its slot (clamped), as one undo step. */
  async move(id: string, to: number): Promise<SaveResult> {
    const item = await this.#live(id);
    return this.#writer.edit({
      recordId: item.recordId,
      path: item.slotPath,
      value: (values) => withMediaMoved(slotIds(values, item.slotPath), id, to),
      media: () => ({ media: [], blobs: [], changes: [] }),
    });
  }

  /** Sets media item `id`'s caption, stamped for merge, as one undo step. The same text writes nothing. */
  async caption(id: string, caption: string): Promise<MediaRow> {
    const { session } = this.#context;
    let saved = await this.#live(id);
    await this.#writer.step(async () => {
      const current = await this.#live(id);
      saved = current;
      if (current.caption === caption)
        return { projectId: current.projectId, media: [], changes: [] };
      saved = { ...touchedMedia(current, session, session.now(), 'caption'), caption };
      return {
        projectId: current.projectId,
        media: [saved],
        changes: [
          {
            store: 'media',
            recordId: id,
            path: 'caption',
            before: current.caption,
            after: caption,
          },
        ],
      };
    });
    return saved;
  }

  /** The live media items in record `recordId`'s slot at `slotPath`, in the slot's order. */
  async inSlot(recordId: string, slotPath: string): Promise<MediaRow[]> {
    const { db } = this.#context;
    const record = await db.records.get(recordId);
    if (record === undefined) return [];
    const ids = slotIds(record.data, slotPath);
    const rows = await db.media.bulkGet(ids);
    return rows.filter((row): row is MediaRow => row !== undefined && !row.deleted);
  }

  /**
   * Checks that `projectId`'s media slots and media store agree (see {@link MediaProblem}). Every
   * write keeps them in step, so any problem means a bug or damaged data. Reads no file bytes.
   */
  async check(projectId: string): Promise<MediaProblem[]> {
    const { db, classes } = this.#context;
    return db.transaction('r', db.records, db.media, db.blobs, async () => {
      const [records, items] = await Promise.all([
        db.records.where('projectId').equals(projectId).toArray(),
        db.media.where('projectId').equals(projectId).toArray(),
      ]);
      const byId = new Map(items.map((item) => [item.id, item]));
      const listed = new Set<string>();
      const problems: MediaProblem[] = [];
      for (const record of records.filter((r) => !r.deleted)) {
        const fields = classes.get(record.classId)?.fields ?? [];
        for (const { path } of mediaSlotsOf(fields)) {
          for (const mediaId of slotIds(record.data, path)) {
            listed.add(mediaId);
            const item = byId.get(mediaId);
            const at = { mediaId, recordId: record.id, slotPath: path };
            if (item === undefined) problems.push({ problem: 'missingItem', ...at });
            else if (item.deleted) problems.push({ problem: 'removedListed', ...at });
          }
        }
      }
      const live = items.filter((item) => !item.deleted);
      const keys = live.flatMap(blobKeysOf);
      const stored = new Set(await db.blobs.where('key').anyOf(keys).primaryKeys());
      for (const item of live) {
        const at = { mediaId: item.id, recordId: item.recordId, slotPath: item.slotPath };
        if (!listed.has(item.id)) problems.push({ problem: 'unlisted', ...at });
        if (blobKeysOf(item).some((key) => !stored.has(key)))
          problems.push({ problem: 'missingBlob', ...at });
      }
      return problems;
    });
  }

  /** Media item `id`, tombstoned or not, or `undefined`. */
  async get(id: string): Promise<MediaRow | undefined> {
    return this.#context.db.media.get(id);
  }

  /** The stored file (original or thumbnail) with key `key`, or `undefined`. */
  async blob(key: string): Promise<Blob | undefined> {
    return (await this.#context.db.blobs.get(key))?.blob;
  }

  /** Media item `id`; an error when it is missing or removed. */
  async #live(id: string): Promise<MediaRow> {
    const item = await this.#context.db.media.get(id);
    if (item === undefined) throw new Error(`No media item ${id}`);
    if (item.deleted) throw new Error(`Media item ${id} is removed`);
    return item;
  }
}

/** The blob keys of `item`: its original's and, when it has one, its thumbnail's. */
function blobKeysOf(item: MediaRow): string[] {
  return item.thumbKey === undefined ? [item.blobKey] : [item.blobKey, item.thumbKey];
}

/** `item` with its update stamps, by `session`, and the stamp of `path` set to `at`. */
export function touchedMedia(item: MediaRow, session: Session, at: string, path: string): MediaRow {
  return {
    ...item,
    updatedAt: at,
    updatedBy: session.userName,
    deviceId: session.deviceId,
    stamps: { ...item.stamps, [path]: at },
  };
}

/** The optional facts of `input` that are known, so absent ones stay absent (not undefined). */
function optionalFacts(input: MediaInput): Partial<MediaRow> {
  const facts: Partial<Record<'width' | 'height' | 'durationSec' | 'orientation', number>> = {};
  if (input.width !== undefined) facts.width = input.width;
  if (input.height !== undefined) facts.height = input.height;
  if (input.durationSec !== undefined) facts.durationSec = input.durationSec;
  if (input.orientation !== undefined) facts.orientation = input.orientation;
  return facts;
}
