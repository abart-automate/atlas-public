/**
 * Stored records, checked and brought up to date. Stored rows are typed but not trusted: an older
 * app or a bad import may have written them. Used by everything that reads records.
 *
 * @packageDocumentation
 */
import {
  migrateData,
  recordEnvelopeSchema,
  type ClassRegistry,
  type MigrationRegistry,
} from '../domain/index.ts';
import type { RecordRow } from './database.ts';

/**
 * Thrown when a stored record cannot be read: its envelope is damaged, its class is unknown, or it
 * was written by a newer app version (update the app to read it).
 */
export class StoredRecordError extends Error {
  readonly recordId: string;

  constructor(recordId: string, reason: string) {
    super(`Record ${recordId} cannot be read: ${reason}`);
    this.name = 'StoredRecordError';
    this.recordId = recordId;
  }
}

/** The schema a stored record is read with: its class and the migrations between versions. */
export interface RecordSchema {
  readonly classes: ClassRegistry;
  readonly migrations: MigrationRegistry;
}

/** `row` checked as a record envelope, or a {@link StoredRecordError} saying why it is not one. */
export function checkedRecord(row: RecordRow): RecordRow {
  const parsed = recordEnvelopeSchema.safeParse(row);
  if (parsed.success) return parsed.data;
  throw new StoredRecordError(
    row.id,
    `damaged envelope (${parsed.error.issues[0]?.message ?? ''})`,
  );
}

/** `row` at its class's current version: the same object when it already is. */
export function migratedRecord(schema: RecordSchema, row: RecordRow): RecordRow {
  const definition = schema.classes.get(row.classId);
  if (definition === undefined) {
    throw new StoredRecordError(row.id, `unknown class "${row.classId}"`);
  }
  if (row.schemaVersion === definition.version) return row;
  const result = migrateData(definition, schema.migrations, row.data, row.schemaVersion);
  if (!result.ok) throw new StoredRecordError(row.id, result.reason);
  return { ...row, data: { ...result.data }, schemaVersion: definition.version };
}

/** `row` checked and at its class's current version. */
export function currentRecord(schema: RecordSchema, row: RecordRow): RecordRow {
  return migratedRecord(schema, checkedRecord(row));
}

/**
 * `row` checked and current, in a list of one, or an empty list when it cannot be read: for
 * derived stores and queries, which skip such a record. Reading it directly reports the problem.
 */
export function readableRecord(schema: RecordSchema, row: RecordRow): RecordRow[] {
  try {
    return [currentRecord(schema, row)];
  } catch (error) {
    if (error instanceof StoredRecordError) return [];
    throw error;
  }
}
