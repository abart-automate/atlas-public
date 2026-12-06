/**
 * The record repository: the one way records are read and written. Generic over every class; the
 * class rules come from the domain's class registry and migrations.
 *
 * @packageDocumentation
 */
import {
  migrateData,
  recordEnvelopeSchema,
  type ClassRegistry,
  type MigrationRegistry,
} from '../domain/index.ts';
import type { AtlasDatabase, RecordRow } from './database.ts';
import type { Session } from './session.ts';

/** What the repository works with. Injected, so tests can fix the session and the schema. */
export interface RepositoryContext {
  readonly db: AtlasDatabase;
  readonly session: Session;
  readonly classes: ClassRegistry;
  readonly migrations: MigrationRegistry;
}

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

/** Options for listing records. */
export interface ListOptions {
  /** Include tombstoned records. Off by default. */
  readonly includeDeleted?: boolean;
}

/** Reads and writes records of every class. */
export class RecordRepository {
  readonly #context: RepositoryContext;

  constructor(context: RepositoryContext) {
    this.#context = context;
  }

  /** The record with this ID (tombstoned ones included), migrated to its class's current version. */
  async get(id: string): Promise<RecordRow | undefined> {
    const row = await this.#context.db.records.get(id);
    if (row === undefined) return undefined;
    const [current] = await this.#upToDate([row]);
    return current;
  }

  /** A project's records of one class, migrated to the current version; live ones by default. */
  async list(projectId: string, classId: string, options: ListOptions = {}): Promise<RecordRow[]> {
    const rows = await this.#context.db.records
      .where('[projectId+classId]')
      .equals([projectId, classId])
      .toArray();
    const current = await this.#upToDate(rows);
    return options.includeDeleted === true ? current : current.filter((row) => !row.deleted);
  }

  /**
   * `rows`, checked, with any written at an older class version migrated and saved back. Saving
   * re-reads them in one transaction, so a write made meanwhile is never overwritten by a stale
   * copy.
   */
  async #upToDate(rows: readonly RecordRow[]): Promise<RecordRow[]> {
    const checked = rows.map((row) => this.#check(row));
    const stale = checked.filter((row) => this.#migrated(row) !== row);
    if (stale.length === 0) return checked;
    const { db } = this.#context;
    const saved = await db.transaction('rw', db.records, async () => {
      const fresh = await db.records.bulkGet(stale.map((row) => row.id));
      const migrated = fresh.flatMap((row) =>
        row === undefined ? [] : [this.#migrated(this.#check(row))],
      );
      await db.records.bulkPut(migrated);
      return new Map(migrated.map((row) => [row.id, row]));
    });
    return checked.map((row) => saved.get(row.id) ?? row);
  }

  /**
   * `row` checked as a record envelope, or a {@link StoredRecordError} saying why it is not one.
   * Stored rows are typed but not trusted: an older app or a bad import may have written them.
   */
  #check(row: RecordRow): RecordRow {
    const parsed = recordEnvelopeSchema.safeParse(row);
    if (parsed.success) return parsed.data;
    throw new StoredRecordError(
      row.id,
      `damaged envelope (${parsed.error.issues[0]?.message ?? ''})`,
    );
  }

  /** `row` at its class's current version: the same object when it already is. */
  #migrated(row: RecordRow): RecordRow {
    const definition = this.#context.classes.get(row.classId);
    if (definition === undefined) {
      throw new StoredRecordError(row.id, `unknown class "${row.classId}"`);
    }
    if (row.schemaVersion === definition.version) return row;
    const result = migrateData(definition, this.#context.migrations, row.data, row.schemaVersion);
    if (!result.ok) throw new StoredRecordError(row.id, result.reason);
    return { ...row, data: { ...result.data }, schemaVersion: definition.version };
  }
}
