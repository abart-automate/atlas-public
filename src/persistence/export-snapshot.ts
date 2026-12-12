/**
 * The data an export holds, read in one read transaction so it is consistent while the user keeps
 * working (Phase 4 A2). Records come at their class's current version, tombstones included; derived
 * stores, history and device settings are never read. Blobs are not read here: the ZIP writer
 * streams them one at a time by their keys.
 *
 * @packageDocumentation
 */
import { areaScope, userAttributeSchema, type UserAttribute } from '../domain/index.ts';
import type { AtlasDatabase, MediaRow, RecordRow } from './database.ts';
import { currentRecord, StoredRecordError, type RecordSchema } from './stored-records.ts';

/** What to export: the whole project or one Area (DECISIONS › Export by Area). */
export type SnapshotScope =
  { readonly kind: 'project' } | { readonly kind: 'area'; readonly areaId: string };

/** A stored row that could not be read, so it is left out of the export. */
export interface UnreadableRow {
  readonly id: string;
  readonly reason: string;
}

/** Everything an export writes, apart from the blobs. */
export interface ExportSnapshot {
  readonly project: RecordRow;
  /** Every record in scope, the project's included, at its class's current version. */
  readonly records: readonly RecordRow[];
  /** Every media item of those records, tombstones included. */
  readonly media: readonly MediaRow[];
  /** Each class's custom field definitions, in display order. */
  readonly userAttributes: Readonly<Record<string, readonly UserAttribute[]>>;
  /** The current version of every class (class ID → version). */
  readonly classVersions: Readonly<Record<string, number>>;
  /** Records and custom field definitions of the project that could not be read. */
  readonly unreadable: readonly UnreadableRow[];
}

/** A snapshot, or why there is none. */
export type SnapshotResult =
  | { readonly ok: true; readonly snapshot: ExportSnapshot }
  | { readonly ok: false; readonly reason: 'no-project' | 'no-area' };

/** Reads what an export of `projectId` (or one of its Areas) holds. */
export async function exportSnapshot(
  db: AtlasDatabase,
  schema: RecordSchema,
  projectId: string,
  scope: SnapshotScope = { kind: 'project' },
): Promise<SnapshotResult> {
  return db.transaction('r', db.records, db.media, db.userAttributes, async () => {
    const unreadable: UnreadableRow[] = [];
    const records = (await db.records.where('projectId').equals(projectId).toArray()).flatMap(
      (row) => {
        try {
          return [currentRecord(schema, row)];
        } catch (error) {
          if (!(error instanceof StoredRecordError)) throw error;
          unreadable.push({ id: row.id, reason: error.message });
          return [];
        }
      },
    );
    const project = records.find((record) => record.id === projectId);
    if (project === undefined) return { ok: false, reason: 'no-project' } as const;
    let inScope = records;
    if (scope.kind === 'area') {
      if (!records.some((record) => record.id === scope.areaId)) {
        return { ok: false, reason: 'no-area' } as const;
      }
      const ids = areaScope(scope.areaId, projectId, records, (classId) =>
        schema.classes.get(classId),
      );
      inScope = records.filter((record) => ids.has(record.id));
    }
    const recordIds = new Set(inScope.map((record) => record.id));
    const media = (await db.media.where('projectId').equals(projectId).toArray()).filter((item) =>
      recordIds.has(item.recordId),
    );
    const userAttributes: Record<string, UserAttribute[]> = {};
    for (const row of await db.userAttributes.toArray()) {
      userAttributes[row.classId] = row.attributes.flatMap((entry, index) => {
        const parsed = userAttributeSchema.safeParse(entry);
        if (parsed.success) return [parsed.data];
        unreadable.push({
          id: `${row.classId}.userData[${String(index)}]`,
          reason: 'damaged custom field',
        });
        return [];
      });
    }
    const classVersions = Object.fromEntries(
      schema.classes.all.map((definition) => [definition.id, definition.version]),
    );
    return {
      ok: true,
      snapshot: { project, records: inScope, media, userAttributes, classVersions, unreadable },
    } as const;
  });
}
