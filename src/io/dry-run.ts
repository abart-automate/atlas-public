/**
 * The dry run of an import (Phase 4 C4; DECISIONS › Import): merges a checked, migrated import
 * with this phone's data in memory and lists what would happen (new records, changed ones field
 * by field with labels, deletes, restores, unchanged), the ties to choose (DECISIONS › Equal
 * stamps), media to add, custom field changes and conflicts, and the merged records' validation.
 * Nothing is written: the result carries the rows the apply step writes.
 *
 * Validation looks links up among this phone's records with the merged ones in place, and checks
 * port parameters against their Network's protocol. Checks across records (duplicate addresses,
 * subnets) only ever warn, so they are left to the stored data after the import.
 *
 * @packageDocumentation
 */
import {
  findField,
  mergeAttributes,
  mergeMediaItem,
  mergeRecord,
  PROTOCOLS,
  recordKeys,
  recordValidationContext,
  recordValues,
  sameValue,
  TOMBSTONE_PATH,
  userAttributeSchema,
  validateRecord,
  withUserAttributes,
  type AttributeChange,
  type AttributeConflict,
  type ClassDefinition,
  type MediaItem,
  type MergeTie,
  type RecordEnvelope,
  type TieChoice,
  type UserAttribute,
} from '../domain/index.ts';
import type { AtlasDatabase } from '../persistence/database.ts';
import {
  currentRecord,
  StoredRecordError,
  type RecordSchema,
} from '../persistence/stored-records.ts';
import type { ReadImport } from './read-import.ts';

/** One field a merge changes here. */
export interface FieldDiff {
  readonly path: string;
  readonly label: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** One record the import adds or changes here. */
export interface RecordDiff {
  readonly id: string;
  readonly classId: string;
  readonly classLabel: string;
  readonly name: string;
  readonly kind: 'new' | 'changed' | 'deleted' | 'restored';
  /** The changed fields; empty for a new record. */
  readonly fields: readonly FieldDiff[];
}

/** A tie for the person importing to choose, with the choice made so far. */
export interface TieToChoose {
  /** Key for the choices map: see {@link tieKey}. */
  readonly key: string;
  readonly kind: 'record' | 'media';
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly label: string;
  readonly local: unknown;
  readonly incoming: unknown;
  readonly choice?: TieChoice;
}

/** A validation problem of a merged record. */
export interface MergedIssue {
  readonly recordId: string;
  readonly name: string;
  readonly path: string;
  readonly label: string;
  readonly message: string;
}

/** What the apply step writes, worked out by the dry run. */
export interface MergedWrites {
  /** Records to write: new here, or different from the stored row. */
  readonly records: readonly RecordEnvelope[];
  readonly media: readonly MediaItem[];
  /** Blobs of media new here that the import holds. */
  readonly blobs: readonly (readonly [key: string, blob: Blob])[];
  /** Custom field definitions after the union, by class. */
  readonly attributes: Readonly<Record<string, readonly UserAttribute[]>>;
}

/** The outcome of a dry run. */
export interface DryRun {
  readonly projectId: string;
  readonly records: readonly RecordDiff[];
  /** Records the import holds that change nothing here. */
  readonly unchanged: number;
  /** Records deleted elsewhere that this phone never had: kept as tombstones, not listed. */
  readonly tombstonesAdded: number;
  readonly media: {
    /**
     * Media originals this phone gains: of new items, and of items it has without their bytes
     * (from a JSON import). Files already stored here are not counted.
     */
    readonly added: number;
    readonly addedBytes: number;
    /** New media items whose bytes the import does not hold (a JSON export, or a missing blob). */
    readonly notIncluded: number;
    /** Existing items whose caption or tombstone changes. */
    readonly changed: number;
  };
  readonly attributeChanges: readonly AttributeChange[];
  readonly attributeConflicts: readonly AttributeConflict[];
  readonly ties: readonly TieToChoose[];
  /** Ties with no choice yet: the import waits for them. */
  readonly undecided: number;
  readonly errors: readonly MergedIssue[];
  readonly warnings: readonly MergedIssue[];
  /** Rows that cannot be merged at all (an ID used here for another project or class). */
  readonly problems: readonly string[];
  /** Whether the import may be applied as it stands. */
  readonly ready: boolean;
  readonly writes: MergedWrites;
}

/** The key of a tie in the choices map. */
export function tieKey(tie: Pick<MergeTie, 'id' | 'path'>): string {
  return `${tie.id}|${tie.path}`;
}

/** The label of `path` in `definition`, or the path itself. */
function labelOf(definition: ClassDefinition | undefined, path: string): string {
  if (path === TOMBSTONE_PATH) return 'Deleted';
  return (definition === undefined ? undefined : findField(definition.fields, path)?.label) ?? path;
}

/** Works out what importing `read` (checked and migrated) would do here. Writes nothing. */
export async function dryRun(
  db: AtlasDatabase,
  schema: RecordSchema,
  read: Pick<ReadImport, 'manifest' | 'data' | 'blobs'>,
  choices: ReadonlyMap<string, TieChoice> = new Map(),
): Promise<DryRun> {
  const projectId = read.manifest.project.id;
  const { data } = read;
  const problems: string[] = [];

  const tables = [db.records, db.media, db.userAttributes, db.blobs];
  const state = await db.transaction('r', tables, async () => ({
    project: await db.records.where('projectId').equals(projectId).toArray(),
    clashes: await db.records.bulkGet(data.records.map((record) => record.id)),
    media: await db.media.bulkGet(data.media.map((item) => item.id)),
    attributes: await db.userAttributes.toArray(),
    // Of the files the import holds, those this phone already has.
    storedBlobs: await db.blobs
      .where(':id')
      .anyOf([...read.blobs.keys()])
      .primaryKeys(),
  }));

  // This phone's records, current and readable; incoming IDs it cannot read block the import.
  const local = new Map<string, RecordEnvelope>();
  const seen = new Set<string>();
  for (const row of [...state.project, ...state.clashes]) {
    if (row === undefined || seen.has(row.id)) continue;
    seen.add(row.id);
    try {
      local.set(row.id, currentRecord(schema, row));
    } catch (error) {
      if (!(error instanceof StoredRecordError)) throw error;
      if (data.records.some((record) => record.id === row.id)) {
        problems.push(`${error.message} (on this phone)`);
      }
    }
  }

  const localAttributes = Object.fromEntries(
    state.attributes.map((row) => [
      row.classId,
      row.attributes.flatMap((entry) => {
        const parsed = userAttributeSchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }),
    ]),
  );
  const attributeMerge = mergeAttributes(localAttributes, data.userAttributes);
  const definitionOf = (classId: string) => {
    const definition = schema.classes.get(classId);
    return definition === undefined
      ? undefined
      : withUserAttributes(definition, attributeMerge.attributes).definition;
  };

  const ties: TieToChoose[] = [];
  const resolveFor =
    (kind: TieToChoose['kind'], name: (id: string) => string, classId?: string) =>
    (tie: MergeTie): TieChoice => {
      const key = tieKey(tie);
      const choice = choices.get(key);
      ties.push({
        key,
        kind,
        id: tie.id,
        name: name(tie.id),
        path: tie.path,
        label: classId === undefined ? tie.path : labelOf(definitionOf(classId), tie.path),
        local: tie.local,
        incoming: tie.incoming,
        ...(choice === undefined ? {} : { choice }),
      });
      return choice ?? 'local';
    };

  const merged = new Map(local);
  const diffs: RecordDiff[] = [];
  const writes: RecordEnvelope[] = [];
  let unchanged = 0;
  let tombstonesAdded = 0;
  for (const incoming of data.records) {
    const mine = local.get(incoming.id);
    if (mine !== undefined && (mine.projectId !== projectId || mine.classId !== incoming.classId)) {
      problems.push(
        `Record ${incoming.id} is a different record here (${mine.classId} in another project or class)`,
      );
      continue;
    }
    const definition = definitionOf(incoming.classId);
    const name = recordKeys(recordValues(mine ?? incoming)).name;
    const result = mergeRecord(
      mine,
      incoming,
      resolveFor('record', () => name, incoming.classId),
    );
    merged.set(incoming.id, result.row);
    if (mine === undefined || !sameValue(result.row, mine)) writes.push(result.row);
    const base = {
      id: incoming.id,
      classId: incoming.classId,
      classLabel: definition?.label ?? incoming.classId,
      name: recordKeys(recordValues(result.row)).name || name,
    };
    if (mine === undefined) {
      if (incoming.deleted) tombstonesAdded += 1;
      else diffs.push({ ...base, kind: 'new', fields: [] });
      continue;
    }
    if (result.changes.length === 0) {
      unchanged += 1;
      continue;
    }
    const kind =
      !mine.deleted && result.row.deleted
        ? 'deleted'
        : mine.deleted && !result.row.deleted
          ? 'restored'
          : 'changed';
    diffs.push({
      ...base,
      kind,
      fields: result.changes.map((change) => ({
        ...change,
        label: labelOf(definition, change.path),
      })),
    });
  }

  const mediaWrites: MediaItem[] = [];
  const blobs: [string, Blob][] = [];
  const media = { added: 0, addedBytes: 0, notIncluded: 0, changed: 0 };
  const localMedia = new Map(
    state.media.flatMap((item) => (item === undefined ? [] : [[item.id, item] as const])),
  );
  const stored = new Set(state.storedBlobs);
  /**
   * Takes the import's files of live `item` that this phone lacks (all of a new item's; for an
   * item it already has, those a JSON import left out). Whether the original is here afterwards.
   */
  const takeFiles = (item: MediaItem): boolean => {
    const blob = read.blobs.get(item.blobKey);
    if (stored.has(item.blobKey)) {
      // Kept as it is: blobs never change.
    } else if (blob === undefined) {
      return false;
    } else {
      media.added += 1;
      media.addedBytes += blob.size;
      blobs.push([item.blobKey, blob]);
    }
    const thumb = item.thumbKey === undefined ? undefined : read.blobs.get(item.thumbKey);
    if (item.thumbKey !== undefined && thumb !== undefined && !stored.has(item.thumbKey)) {
      blobs.push([item.thumbKey, thumb]);
    }
    return true;
  };
  for (const incoming of data.media) {
    const mine = localMedia.get(incoming.id);
    if (mine !== undefined && mine.projectId !== projectId) {
      problems.push(`Media item ${incoming.id} belongs to another project here`);
      continue;
    }
    const result = mergeMediaItem(
      mine,
      incoming,
      resolveFor('media', () => incoming.fileName),
    );
    if (mine === undefined) {
      mediaWrites.push(result.row);
      if (!incoming.deleted && !takeFiles(incoming)) media.notIncluded += 1;
      continue;
    }
    if (!result.row.deleted) takeFiles(result.row);
    if (!sameValue(result.row, mine)) mediaWrites.push(result.row);
    if (result.changes.length > 0) media.changed += 1;
  }

  // Validate every merged record that is listed and live.
  const context = recordValidationContext(PROTOCOLS, (id) => {
    const record = merged.get(id);
    return record === undefined || record.deleted
      ? undefined
      : { classId: record.classId, data: recordValues(record) };
  });
  const errors: MergedIssue[] = [];
  const warnings: MergedIssue[] = [];
  for (const diff of diffs) {
    const record = merged.get(diff.id);
    const definition = definitionOf(diff.classId);
    if (record === undefined || record.deleted || definition === undefined) continue;
    const validation = validateRecord(
      definition,
      { id: record.id, data: recordValues(record) },
      context,
    );
    const issue = (found: { path: string; message: string }): MergedIssue => ({
      recordId: record.id,
      name: diff.name,
      path: found.path,
      label: labelOf(definition, found.path),
      message: found.message,
    });
    errors.push(...validation.errors.map(issue));
    warnings.push(...validation.warnings.map(issue));
  }

  const undecided = ties.filter((tie) => tie.choice === undefined).length;
  return {
    projectId,
    records: diffs,
    unchanged,
    tombstonesAdded,
    media,
    attributeChanges: attributeMerge.changes,
    attributeConflicts: attributeMerge.conflicts,
    ties,
    undecided,
    errors,
    warnings,
    problems,
    ready:
      problems.length === 0 &&
      errors.length === 0 &&
      attributeMerge.conflicts.length === 0 &&
      undecided === 0,
    writes: { records: writes, media: mediaWrites, blobs, attributes: attributeMerge.attributes },
  };
}
