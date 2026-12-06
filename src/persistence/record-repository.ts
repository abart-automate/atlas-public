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
  recordValues,
  USER_DATA,
  validateRecord,
  valueAtPath,
  walkFields,
  withValueAt,
  type ClassDefinition,
  type RecordIssue,
} from '../domain/index.ts';
import type { AtlasDatabase, HistoryRow, RecordRow, RollupRow } from './database.ts';
import type { Session } from './session.ts';
import { SettingsRepository } from './settings-repository.ts';
import { checkedRecord, migratedRecord, type RecordSchema } from './stored-records.ts';
import {
  checkProject,
  derivedTables,
  rebuildProject,
  rollupOf,
  writeDerived,
  type Difference,
} from './derived-stores.ts';
import { LinkQueries } from './links.ts';

export { StoredRecordError } from './stored-records.ts';

/** How many undo steps each project keeps (DECISIONS › Undo). */
export const HISTORY_STEPS = 200;

/** What the repository works with. Injected, so tests can fix the session and the schema. */
export interface RepositoryContext extends RecordSchema {
  readonly db: AtlasDatabase;
  readonly session: Session;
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

/**
 * Reads and writes records of every class, keeping their summaries in step. Change settings
 * through {@link settings}, which rebuilds summaries the change affects.
 */
export class RecordRepository {
  readonly #context: RepositoryContext;
  readonly #settings: SettingsRepository;
  readonly #links: LinkQueries;

  constructor(context: RepositoryContext) {
    this.#context = context;
    this.#settings = new SettingsRepository(context.db, context);
    this.#links = new LinkQueries(context.db, context);
  }

  /** Questions answered from the link index, such as the switch port picker's. */
  get links(): LinkQueries {
    return this.#links;
  }

  /** The settings these records are checked and summarised with. */
  get settings(): SettingsRepository {
    return this.#settings;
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
    const definition = this.#settings.classDefinition(classId);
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
    const { definition } = await this.#settings.effectiveDefinition(draft.classId);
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
    await db.transaction('rw', this.#writeTables(), async () => {
      await db.records.add(record);
      await this.#putDerived([record]);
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
    return db.transaction('rw', this.#writeTables(), async (): Promise<SaveResult> => {
      const row = await this.#stored(recordId);
      if (row.deleted) throw new Error(`Record ${recordId} is deleted`);
      const { definition } = await this.#settings.effectiveDefinition(row.classId);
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
      await this.#putDerived([record]);
      await this.#clearRedo(row.projectId);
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
      await this.#trimHistory(row.projectId);
      return { ok: true, record, warnings };
    });
  }

  /**
   * Record counts per class and completion of a Project (`scopeId` = the project ID), Area or
   * Panel. Empty when no record is in it.
   */
  async rollup(projectId: string, scopeId: string = projectId): Promise<RollupRow> {
    return rollupOf(this.#context.db, scopeId, projectId);
  }

  /** Rebuilds the links, summaries and roll-ups of `projectId` from its records (after import). */
  async rebuildDerived(projectId: string): Promise<void> {
    await rebuildProject(this.#settings.derivedContext(), projectId);
  }

  /**
   * The consistency check: every derived row of `projectId` that differs from a rebuild from its
   * records. Changes nothing unless `repair` is set, which keeps the rebuild.
   */
  async checkDerived(
    projectId: string,
    options: { readonly repair?: boolean } = {},
  ): Promise<Difference[]> {
    return checkProject(this.#settings.derivedContext(), projectId, options);
  }

  /**
   * Undoes the project's newest step that is not undone: every path in it goes back to its value
   * before, newest first. Returns the records changed; none when there is nothing to undo.
   */
  async undo(projectId: string): Promise<RecordRow[]> {
    return this.#replay(projectId, 'undo');
  }

  /** Redoes the project's oldest undone step. Returns the records changed; none when nothing. */
  async redo(projectId: string): Promise<RecordRow[]> {
    return this.#replay(projectId, 'redo');
  }

  /**
   * Undo or redo of one step. The values are restored but stamped now, as for any edit, so merge
   * sees the undo as the newest change (DECISIONS › Undo stamps). No validation: the values were
   * valid when written.
   */
  async #replay(projectId: string, direction: 'undo' | 'redo'): Promise<RecordRow[]> {
    const { db, session } = this.#context;
    this.#requireUserName();
    return db.transaction('rw', this.#writeTables(), async () => {
      const rows = await this.#projectHistory(projectId);
      const pick =
        direction === 'undo'
          ? rows.filter((r) => r.undone !== true).at(-1)
          : rows.find((r) => r.undone === true);
      if (pick === undefined) return [];
      const stepRows = rows.filter((r) => r.step === pick.step);
      const ordered = direction === 'undo' ? [...stepRows].reverse() : stepRows;
      const at = session.now();
      const changed = new Map<string, RecordRow>();
      for (const entry of ordered) {
        const current = changed.get(entry.recordId) ?? (await this.#stored(entry.recordId));
        const value = direction === 'undo' ? entry.before : entry.after;
        changed.set(entry.recordId, {
          ...current,
          ...splitValues(withValueAt(recordValues(current), entry.fieldPath, value)),
          updatedAt: at,
          updatedBy: session.userName,
          deviceId: session.deviceId,
          stamps: { ...current.stamps, [entry.fieldPath]: at },
        });
      }
      const records = [...changed.values()];
      await db.records.bulkPut(records);
      await this.#putDerived(records);
      await db.history.bulkPut(stepRows.map((r) => ({ ...r, undone: direction === 'undo' })));
      return records;
    });
  }

  /** The stored record `id`, checked and migrated; a missing one is an error. */
  async #stored(id: string): Promise<RecordRow> {
    const stored = await this.#context.db.records.get(id);
    if (stored === undefined) throw new Error(`No record ${id}`);
    return this.#migrated(checkedRecord(stored));
  }

  /** Every store a record write touches: the records, the derived stores and history. */
  #writeTables() {
    const { db } = this.#context;
    return [...derivedTables(db), db.history];
  }

  /**
   * Updates what is derived from `records`: links, summaries and roll-ups. Call inside a
   * transaction over {@link #writeTables}.
   */
  async #putDerived(records: readonly RecordRow[]): Promise<void> {
    await writeDerived(this.#settings.derivedContext(), records);
  }

  /** A project's history, oldest first. Small: it is trimmed to {@link HISTORY_STEPS} steps. */
  async #projectHistory(projectId: string): Promise<HistoryRow[]> {
    return this.#context.db.history
      .where('[projectId+seq]')
      .between([projectId, -Infinity], [projectId, Infinity])
      .toArray();
  }

  /** Drops the redo list: a new change after an undo replaces what was undone. */
  async #clearRedo(projectId: string): Promise<void> {
    const undone = (await this.#projectHistory(projectId)).filter((r) => r.undone === true);
    await this.#context.db.history.bulkDelete(undone.flatMap((r) => r.seq ?? []));
  }

  /** Keeps only the newest {@link HISTORY_STEPS} steps of a project's history. */
  async #trimHistory(projectId: string): Promise<void> {
    const rows = await this.#projectHistory(projectId);
    const steps = [...new Set(rows.map((r) => r.step))];
    const dropped = new Set(steps.slice(0, Math.max(0, steps.length - HISTORY_STEPS)));
    if (dropped.size === 0) return;
    await this.#context.db.history.bulkDelete(
      rows.filter((r) => dropped.has(r.step)).flatMap((r) => r.seq ?? []),
    );
  }

  /** Every write is stamped with the user name, so none happens before first run sets it. */
  #requireUserName(): void {
    if (this.#context.session.userName === '') {
      throw new Error('Cannot save before the user name is set');
    }
  }

  /**
   * `rows`, checked, with any written at an older class version migrated and saved back. Saving
   * re-reads them in one transaction, so a write made meanwhile is never overwritten by a stale
   * copy.
   */
  async #upToDate(rows: readonly RecordRow[]): Promise<RecordRow[]> {
    const checked = rows.map(checkedRecord);
    const stale = checked.filter((row) => this.#migrated(row) !== row);
    if (stale.length === 0) return checked;
    const { db } = this.#context;
    // Derived rows were built from the old version, so they are rewritten with the record.
    const saved = await db.transaction('rw', this.#writeTables(), async () => {
      const fresh = await db.records.bulkGet(stale.map((row) => row.id));
      const migrated = fresh.flatMap((row) =>
        row === undefined ? [] : [this.#migrated(checkedRecord(row))],
      );
      await db.records.bulkPut(migrated);
      await this.#putDerived(migrated);
      return new Map(migrated.map((row) => [row.id, row]));
    });
    return checked.map((row) => saved.get(row.id) ?? row);
  }

  /** `row` at its class's current version: the same object when it already is. */
  #migrated(row: RecordRow): RecordRow {
    return migratedRecord(this.#context, row);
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
