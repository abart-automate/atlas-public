/**
 * The record repository: the one way records are read and written. Generic over every class; the
 * class rules come from the domain's class registry and migrations.
 *
 * @packageDocumentation
 */
import {
  applyFieldChange,
  defaultValues,
  findField,
  migrateData,
  recordEnvelopeSchema,
  recordValues,
  USER_DATA,
  validateRecord,
  valueAtPath,
  walkFields,
  type ClassDefinition,
  type ClassRegistry,
  type MigrationRegistry,
  type RecordIssue,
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

/**
 * A new record, held only in memory until it is saved. Discarding a draft needs nothing: it was
 * never stored.
 */
export interface Draft {
  readonly id: string;
  readonly projectId: string;
  readonly classId: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly userData: Readonly<Record<string, unknown>>;
}

/** The result of a save: errors block it; warnings never do. */
export type SaveResult =
  | { readonly ok: true; readonly record: RecordRow; readonly warnings: readonly RecordIssue[] }
  | {
      readonly ok: false;
      readonly errors: readonly RecordIssue[];
      readonly warnings: readonly RecordIssue[];
    };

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
   * A new draft of `classId` in `projectId`, starting from the class's defaults, with a new ID.
   * Nothing is stored until {@link save}.
   */
  newDraft(projectId: string, classId: string): Draft {
    const definition = this.#definition(classId);
    return {
      id: this.#context.session.newId(),
      projectId,
      classId,
      data: defaultValues(definition.fields),
      userData: {},
    };
  }

  /**
   * Saves a draft as a new record. The validator's errors block the save and come back; its
   * warnings come back either way. The record is written with its creation and update stamps, the
   * device ID, the class version and a stamp for every field holding a value, in one transaction
   * with the derived stores. Saving a draft twice is refused by the database (the ID exists).
   */
  async save(draft: Draft): Promise<SaveResult> {
    const definition = this.#definition(draft.classId);
    const { errors, warnings } = validateRecord(definition, {
      id: draft.id,
      data: recordValues(draft),
    });
    if (errors.length > 0) return { ok: false, errors, warnings };

    const { session, db } = this.#context;
    this.#requireUserName();
    const at = session.now();
    const record: RecordRow = {
      id: draft.id,
      projectId: draft.projectId,
      classId: draft.classId,
      schemaVersion: definition.version,
      data: draft.data,
      userData: draft.userData,
      createdAt: at,
      createdBy: session.userName,
      updatedAt: at,
      updatedBy: session.userName,
      deviceId: session.deviceId,
      stamps: Object.fromEntries(filledPaths(definition, recordValues(draft)).map((p) => [p, at])),
      deleted: false,
    };
    // Derived stores (summaries, links, roll-ups) join this transaction as they arrive (C1–C3).
    await db.transaction('rw', db.records, async () => {
      await db.records.add(record);
    });
    return { ok: true, record, warnings };
  }

  /**
   * Changes one field of a stored record and commits at once (no Save step). Conditional fields
   * the change makes apply are filled from their defaults in the same change. The record's
   * update stamps, the changed paths' stamps and one history step are written in one
   * transaction. Validation errors block the change; setting the value a field already holds
   * writes nothing. `value` `undefined` clears the field.
   */
  async edit(recordId: string, path: string, value: unknown): Promise<SaveResult> {
    const { db, session } = this.#context;
    this.#requireUserName();
    return db.transaction('rw', db.records, db.history, async (): Promise<SaveResult> => {
      const stored = await db.records.get(recordId);
      if (stored === undefined) throw new Error(`No record ${recordId}`);
      const row = this.#migrated(this.#check(stored));
      if (row.deleted) throw new Error(`Record ${recordId} is deleted`);
      const definition = this.#definition(row.classId);
      const field = findField(definition.fields, path);
      if (field === undefined || field.type === 'group') {
        throw new Error(`"${path}" is not a field of ${row.classId}`);
      }
      const change = applyFieldChange(definition.fields, recordValues(row), path, value);
      if (change.changes.length === 0) return { ok: true, record: row, warnings: [] };
      const { errors, warnings } = validateRecord(definition, { id: row.id, data: change.values });
      if (errors.length > 0) return { ok: false, errors, warnings };

      const at = session.now();
      const step = session.newId();
      const record: RecordRow = {
        ...row,
        ...splitValues(change.values),
        updatedAt: at,
        updatedBy: session.userName,
        deviceId: session.deviceId,
        stamps: { ...row.stamps, ...Object.fromEntries(change.changes.map((c) => [c.path, at])) },
      };
      await db.records.put(record);
      await db.history.bulkAdd(
        change.changes.map((c) => ({
          projectId: row.projectId,
          step,
          recordId: row.id,
          fieldPath: c.path,
          before: c.before,
          after: c.after,
          at,
        })),
      );
      return { ok: true, record, warnings };
    });
  }

  /** Every write is stamped with the user name, so none happens before first run sets it. */
  #requireUserName(): void {
    if (this.#context.session.userName === '') {
      throw new Error('Cannot save before the user name is set');
    }
  }

  /** The class definition for `classId`; an unknown class is a programming error. */
  #definition(classId: string): ClassDefinition {
    const definition = this.#context.classes.get(classId);
    if (definition === undefined) throw new Error(`Unknown class "${classId}"`);
    return definition;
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

/** The path of every field (not group) of `definition` that holds a value in `values`. */
function filledPaths(
  definition: ClassDefinition,
  values: Readonly<Record<string, unknown>>,
): string[] {
  const paths: string[] = [];
  walkFields(definition.fields, (path, field) => {
    if (field.type !== 'group' && valueAtPath(values, path) !== undefined) paths.push(path);
  });
  return paths;
}

/** Record values (see `recordValues`) split back into core `data` and `userData`. */
function splitValues(values: Readonly<Record<string, unknown>>): {
  data: Record<string, unknown>;
  userData: Record<string, unknown>;
} {
  const { [USER_DATA]: user, ...data } = values;
  const userData =
    typeof user === 'object' && user !== null && !Array.isArray(user)
      ? { ...(user as Readonly<Record<string, unknown>>) }
      : {};
  return { data, userData };
}
