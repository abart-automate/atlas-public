/**
 * The record repository: the one way records are read and written. Generic over every class; the
 * class rules come from the domain's class registry and migrations.
 *
 * @packageDocumentation
 */
import { readCardFacts, type CardFacts } from './card-facts.ts';
import { readFilteredSummaries, type ListFilter } from './list-filters.ts';
import Dexie from 'dexie';
import {
  applyFieldChange,
  compareNaturally,
  defaultValues,
  filterAllows,
  naturalSortKey,
  PROJECT_CLASS_ID,
  recordKeys,
  findField,
  fixedFieldIssues,
  PROTOCOLS,
  recordValues,
  rewriteLink,
  TOMBSTONE_PATH,
  splitRecordValues,
  valueAtPath,
  walkFields,
  withValueAt,
  type ClassDefinition,
  type ProtocolRegistry,
  type RecordIssue,
  type ReferenceField,
  type RecordValidation,
} from '../domain/index.ts';
import type {
  AtlasDatabase,
  BlobRow,
  HistoryRow,
  MediaRow,
  RecordRow,
  RollupRow,
  SummaryRow,
} from './database.ts';
import { MediaRepository, touchedMedia } from './media-repository.ts';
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
import { LinkQueries, type DeletePreview, type Reference } from './links.ts';
import { NetworkQueries } from './networks.ts';
import { RecordChecks, type RecordIssues } from './record-checks.ts';

export { StoredRecordError } from './stored-records.ts';

/** How many undo steps each project keeps (DECISIONS › Undo). */
export const HISTORY_STEPS = 200;

/** About how many blob bytes an import stores per transaction. */
export const APPLY_BATCH_BYTES = 32 * 1024 * 1024;

/** Bytes read at a time when copying a blob into memory. */
const COPY_READ_BYTES = 8 * 1024 * 1024;

/** Progress of storing an import's blobs: bytes stored of those to store. */
export type ByteProgress = (progress: { readonly bytes: number; readonly total: number }) => void;

/** Options for {@link RecordRepository.applyImport}. */
export interface ApplyImportOptions {
  readonly onProgress?: ByteProgress;
  /** Blob bytes per transaction; {@link APPLY_BATCH_BYTES} by default (smaller in tests). */
  readonly batchBytes?: number;
}

/**
 * A copy of `blob` held in memory, read in pieces so no single large buffer is needed. Used where
 * the browser cannot store the original (a slice of a file pieced together from stored blobs).
 */
async function copiedBlob(blob: Blob): Promise<Blob> {
  const pieces: ArrayBuffer[] = [];
  for (let start = 0; start < blob.size; start += COPY_READ_BYTES) {
    pieces.push(
      await blob.slice(start, Math.min(blob.size, start + COPY_READ_BYTES)).arrayBuffer(),
    );
  }
  return new Blob(pieces, { type: blob.type });
}

/** What the repository works with. Injected, so tests can fix the session and the schema. */
export interface RepositoryContext extends RecordSchema {
  readonly db: AtlasDatabase;
  readonly session: Session;
  /** The protocols Networks use; the shipped ones by default. */
  readonly protocols?: ProtocolRegistry;
}

/** A record a reference field may link to (see {@link RecordRepository.linkOptions}). */
export interface LinkOption {
  readonly id: string;
  readonly name: string;
  readonly sortKey: string;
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
 * The result of a delete: done, with the records tombstoned and the parents taken off their lists,
 * or refused, with the preview saying why (something blocks it, or it has children and
 * `withChildren` was not set).
 */
export type DeleteResult =
  | {
      readonly ok: true;
      readonly deleted: readonly RecordRow[];
      readonly unlisted: readonly RecordRow[];
    }
  | { readonly ok: false; readonly preview: DeletePreview };

/** The result of a reassign: the records changed, or the validation errors that stopped it. */
export type ReassignResult =
  | {
      readonly ok: true;
      readonly changed: readonly RecordRow[];
      readonly warnings: readonly RecordIssue[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly RecordIssue[];
      readonly warnings: readonly RecordIssue[];
    };

/** Whether a project has a step to undo and one to redo. */
export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/** One path change of an undo step: of a record, or of a media item when `store` is `media`. */
export interface StepChange {
  readonly store?: 'media';
  readonly recordId: string;
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

/**
 * Media rows, blobs and media changes written in the same transaction and undo step as a record
 * field change (see {@link MediaRepository}).
 */
export interface MediaWrite {
  readonly media: readonly MediaRow[];
  readonly blobs: readonly BlobRow[];
  readonly changes: readonly StepChange[];
}

/**
 * A record field change that also writes media: given the stored record and its effective
 * definition, the new field value from the current values, and the media writes or the errors
 * that refuse the change. Runs inside the change's transaction, so it must not await anything
 * but this database.
 */
export interface MediaEdit {
  readonly recordId: string;
  readonly path: string;
  readonly value: (values: Readonly<Record<string, unknown>>) => unknown;
  readonly media: (
    row: RecordRow,
    definition: ClassDefinition,
  ) => MediaWrite | RecordIssue[] | Promise<MediaWrite | RecordIssue[]>;
}

/**
 * A change to media items alone (such as a caption), written as one undo step of `projectId`.
 * Built inside the step's transaction, so it must not await anything but this database.
 */
export type MediaStep = () => Promise<{
  readonly projectId: string;
  readonly media: readonly MediaRow[];
  readonly changes: readonly StepChange[];
}>;

/** What a confirmed import writes, as its dry run worked it out (Phase 4 C5). */
export interface ImportWrites {
  /** Merged records: new here, or different from the stored row. */
  readonly records: readonly RecordRow[];
  readonly media: readonly MediaRow[];
  /** Blobs of media new here, by key. */
  readonly blobs: readonly (readonly [key: string, blob: Blob])[];
  /** Every class's custom field definitions after the union. */
  readonly attributes: Readonly<Record<string, readonly unknown[]>>;
}

/** What the record repository lends the media repository: its two kinds of write. */
export interface MediaWriter {
  readonly edit: (edit: MediaEdit) => Promise<SaveResult>;
  readonly step: (step: MediaStep) => Promise<void>;
}

/**
 * Reads and writes records of every class, keeping their summaries in step. Change settings
 * through {@link settings}, which rebuilds summaries the change affects.
 */
export class RecordRepository {
  readonly #context: RepositoryContext;
  readonly #settings: SettingsRepository;
  readonly #links: LinkQueries;
  readonly #networks: NetworkQueries;
  readonly #checks: RecordChecks;
  readonly #media: MediaRepository;

  constructor(context: RepositoryContext) {
    this.#context = context;
    const protocols = context.protocols ?? PROTOCOLS;
    this.#settings = new SettingsRepository(context.db, context);
    this.#links = new LinkQueries(context.db, context);
    this.#networks = new NetworkQueries(context.db, context, protocols);
    this.#checks = new RecordChecks({
      db: context.db,
      schema: context,
      protocols,
      settings: this.#settings,
      networks: this.#networks,
    });
    this.#media = new MediaRepository(context, {
      edit: (edit) => this.#edit(edit),
      step: (step) => this.#mediaStep(step),
    });
  }

  /** Media items: add photos, video and audio to a record's media slots (save-per-shot). */
  get media(): MediaRepository {
    return this.#media;
  }

  /**
   * The errors and warnings of stored record `id` now, against current data (the form shows them
   * on open). Worked out when asked, never stored, so never stale (DECISIONS › Warnings on demand).
   */
  async check(id: string): Promise<RecordValidation> {
    return this.#checks.record(id);
  }

  /**
   * The errors and warnings of `draft` now, as {@link save} would find them, without saving: the
   * new-record form shows them once a Save has been refused.
   */
  async checkDraft(draft: Draft): Promise<RecordValidation> {
    const { definition } = await this.#settings.effectiveDefinition(draft.classId);
    return this.#checks.values(definition, draft.id, recordValues(draft));
  }

  /** Whether `projectId` has a step to undo and one to redo, for the form's toolbar. */
  async historyState(projectId: string): Promise<HistoryState> {
    const rows = await this.#projectHistory(projectId);
    return {
      canUndo: rows.some((row) => row.undone !== true),
      canRedo: rows.some((row) => row.undone === true),
    };
  }

  /** Every live record of `projectId` with an error or a warning now: the issues list. */
  async projectIssues(projectId: string): Promise<RecordIssues[]> {
    return this.#checks.project(projectId);
  }

  /** Questions about Networks, such as the starting text of a new port's IP address. */
  get networks(): NetworkQueries {
    return this.#networks;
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
   * The projects on this phone: every live project record (a record whose ID is its project's),
   * in natural order of name.
   */
  async projects(): Promise<RecordRow[]> {
    const { db } = this.#context;
    const ids = (await db.records.orderBy('projectId').uniqueKeys()).map(String);
    const rows = (await db.records.bulkGet(ids)).filter(
      (row): row is RecordRow => row !== undefined && row.id === row.projectId && !row.deleted,
    );
    const named = (await this.#upToDate(rows)).map((row) => ({
      row,
      id: row.id,
      sortKey: naturalSortKey(recordKeys(recordValues(row)).name),
    }));
    return named.sort(compareNaturally).map(({ row }) => row);
  }

  /**
   * What a reference field may link to from a record holding `data`: the live records of the
   * field's target class that its `dependsOn` filter allows (Panel by Area), with their names, in
   * natural order.
   */
  async linkOptions(
    projectId: string,
    field: Pick<ReferenceField, 'target' | 'dependsOn'>,
    data: Readonly<Record<string, unknown>>,
  ): Promise<LinkOption[]> {
    const { dependsOn } = field;
    const rows = await this.list(projectId, field.target);
    return rows
      .map((row) => ({ row, values: recordValues(row) }))
      .filter(({ values }) => dependsOn === undefined || filterAllows(dependsOn, data, values))
      .map(({ row, values }) => {
        const { name } = recordKeys(values);
        return { id: row.id, name, sortKey: naturalSortKey(name) };
      })
      .sort(compareNaturally);
  }

  /** A draft of a new project: its record's ID is the new project's ID. Nothing is stored yet. */
  newProject(): Draft {
    const draft = this.newDraft('', PROJECT_CLASS_ID);
    return { ...draft, projectId: draft.id };
  }

  /**
   * Deletes a project (DECISIONS › Databases): tombstones every live record and media item in it
   * (nothing is removed, blobs are kept), in one transaction with its derived stores, and clears
   * its undo history, since the project leaves the project list and its steps with it. Not an undo
   * step itself.
   */
  async deleteProject(projectId: string): Promise<void> {
    const { db, session } = this.#context;
    this.#requireUserName();
    await db.transaction('rw', this.#writeTables(), async () => {
      const live = (await db.records.where('projectId').equals(projectId).toArray()).filter(
        (row) => !row.deleted,
      );
      const at = session.now();
      const records = new Map<string, RecordRow>();
      for (const row of live) {
        await this.#change(records, [], row.id, TOMBSTONE_PATH, () => true, at);
      }
      const media = (await db.media.where('projectId').equals(projectId).toArray())
        .filter((item) => !item.deleted)
        .map((item) => ({ ...touchedMedia(item, session, at, TOMBSTONE_PATH), deleted: true }));
      await db.media.bulkPut(media);
      const written = [...records.values()];
      await db.records.bulkPut(written);
      await this.#putDerived(written);
      await db.history
        .where('[projectId+seq]')
        .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey])
        .delete();
    });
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
    const { errors, warnings } = await this.#checks.values(
      definition,
      draft.id,
      recordValues(draft),
    );
    if (errors.length > 0) return { ok: false, errors, warnings };

    const { session, db } = this.#context;
    this.#requireUserName();
    const record = this.#newRow(draft, definition, session.now());
    await db.transaction('rw', this.#writeTables(), async () => {
      await db.records.add(record);
      await this.#putDerived([record]);
    });
    return { ok: true, record, warnings };
  }

  /**
   * Saves a draft as a new child of record `parent.recordId`, appended to its children field at
   * `parent.path` (a Card in its Controller's `cards`), in one transaction and one undo step.
   * Undo takes the child off the list and tombstones it, so it never stays live out of reach;
   * redo brings both back. The child's validation errors block the save, as in {@link save}.
   * A parent that is deleted, in another project, or whose field at `path` does not hold
   * children of the draft's class is a programming error and throws.
   */
  async saveChild(
    draft: Draft,
    parent: { readonly recordId: string; readonly path: string },
  ): Promise<SaveResult> {
    const { definition } = await this.#settings.effectiveDefinition(draft.classId);
    const { errors, warnings } = await this.#checks.values(
      definition,
      draft.id,
      recordValues(draft),
    );
    if (errors.length > 0) return { ok: false, errors, warnings };

    const { session, db } = this.#context;
    this.#requireUserName();
    return db.transaction('rw', this.#writeTables(), async (): Promise<SaveResult> => {
      const holder = await this.#stored(parent.recordId);
      const holderDefinition = this.#settings.classDefinition(holder.classId);
      const field = findField(holderDefinition.fields, parent.path);
      if (
        holder.deleted ||
        holder.projectId !== draft.projectId ||
        field?.type !== 'children' ||
        field.childClass !== draft.classId
      ) {
        throw new Error(`"${parent.path}" of ${parent.recordId} cannot hold this ${draft.classId}`);
      }
      const at = session.now();
      const record = this.#newRow(draft, definition, at);
      await db.records.add(record);
      const records = new Map<string, RecordRow>();
      const changes: StepChange[] = [
        { recordId: record.id, path: TOMBSTONE_PATH, before: true, after: false },
      ];
      const append = (values: Readonly<Record<string, unknown>>) => {
        const current = valueAtPath(values, parent.path);
        const listed: readonly unknown[] = Array.isArray(current) ? current : [];
        return [...listed, record.id];
      };
      await this.#change(records, changes, holder.id, parent.path, append, at);
      await this.#writeStep(draft.projectId, [record, ...records.values()], changes, at);
      return { ok: true, record, warnings };
    });
  }

  /**
   * The summaries of `ids`, in that order; a record with no summary (missing or deleted) is left
   * out. For lists of chosen records, such as a Controller's Cards.
   */
  async summariesOf(ids: readonly string[]): Promise<SummaryRow[]> {
    const rows = await this.#context.db.summaries.bulkGet([...ids]);
    return rows.filter((row) => row !== undefined);
  }

  /** A new record's row from `draft`, created and stamped `at` by this session's user. */
  #newRow(draft: Draft, definition: ClassDefinition, at: string): RecordRow {
    const { session } = this.#context;
    return {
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
  }

  /**
   * Changes one field of a stored record and commits at once (no Save step). Conditional fields
   * the change makes apply are filled from their defaults in the same change. The record's
   * update stamps, the changed paths' stamps and one history step are written in one
   * transaction. Validation errors block the change; setting the value a field already holds
   * writes nothing. `value` `undefined` clears the field.
   */
  async edit(recordId: string, path: string, value: unknown): Promise<SaveResult> {
    return this.#edit({ recordId, path, value: () => value, media: () => NO_MEDIA });
  }

  /**
   * One field change, as {@link edit} describes, with the media writes `edit.media` asks for in
   * the same transaction and undo step. A change that leaves the field as it was writes nothing.
   */
  async #edit(edit: MediaEdit): Promise<SaveResult> {
    const { db, session } = this.#context;
    const { recordId, path } = edit;
    this.#requireUserName();
    return db.transaction('rw', this.#writeTables(), async (): Promise<SaveResult> => {
      const row = await this.#stored(recordId);
      if (row.deleted) throw new Error(`Record ${recordId} is deleted`);
      const { definition } = await this.#settings.effectiveDefinition(row.classId);
      const field = findField(definition.fields, path);
      if (field === undefined || field.type === 'group') {
        throw new Error(`"${path}" is not a field of ${row.classId}`);
      }
      const values = recordValues(row);
      const change = applyFieldChange(definition.fields, values, path, edit.value(values));
      if (change.changes.length === 0) return { ok: true, record: row, warnings: [] };
      const media = await edit.media(row, definition);
      const checked = await this.#checks.values(definition, row.id, change.values);
      const errors = [
        ...(Array.isArray(media) ? media : []),
        ...fixedFieldIssues(definition, values, change.values),
        ...checked.errors,
      ];
      const { warnings } = checked;
      if (errors.length > 0 || Array.isArray(media)) return { ok: false, errors, warnings };

      const at = session.now();
      const record: RecordRow = {
        ...this.#touched(
          row,
          at,
          change.changes.map((c) => c.path),
        ),
        ...splitRecordValues(change.values),
      };
      await db.media.bulkPut([...media.media]);
      await db.blobs.bulkPut([...media.blobs]);
      await this.#writeStep(
        row.projectId,
        [record],
        [...media.changes, ...change.changes.map((c) => ({ ...c, recordId: row.id }))],
        at,
      );
      return { ok: true, record, warnings };
    });
  }

  /** Writes a media-only change (see {@link MediaStep}) as one undo step, in one transaction. */
  async #mediaStep(step: MediaStep): Promise<void> {
    const { db, session } = this.#context;
    this.#requireUserName();
    await db.transaction('rw', this.#writeTables(), async () => {
      const { projectId, media, changes } = await step();
      if (changes.length === 0) return;
      await db.media.bulkPut([...media]);
      await this.#writeStep(projectId, [], changes, session.now());
    });
  }

  /**
   * Deletes a record: tombstones it (`deleted: true`, never removed), its children at any depth
   * and their media items (blobs kept), and takes them off the lists of parents that stay, in one transaction and one undo
   * step. Refused, with the preview, while anything else links to them (reassign or clear it
   * first), or when it has children and `withChildren` is not set, so children never go unseen.
   * Show {@link LinkQueries.deletePreview} first (DECISIONS › Delete rules).
   */
  async delete(
    recordId: string,
    options: { readonly withChildren?: boolean } = {},
  ): Promise<DeleteResult> {
    const { db, session } = this.#context;
    this.#requireUserName();
    return db.transaction('rw', this.#writeTables(), async (): Promise<DeleteResult> => {
      const row = await this.#stored(recordId);
      if (row.deleted) throw new Error(`Record ${recordId} is deleted`);
      const preview = await this.#links.deletePreview(recordId);
      const hasChildren = preview.deleted.length > 1;
      if (preview.blockers.length > 0 || (hasChildren && options.withChildren !== true)) {
        return { ok: false, preview };
      }
      const at = session.now();
      const records = new Map<string, RecordRow>();
      const changes: StepChange[] = [];
      for (const { id } of preview.deleted) {
        await this.#change(records, changes, id, TOMBSTONE_PATH, () => true, at);
      }
      await this.#rewrite(records, changes, preview.unlisted, undefined, at);
      // Their media goes with them, in the same step, so undo brings it back too.
      const deletedIds = preview.deleted.map(({ id }) => id);
      const media = (await db.media.where('recordId').anyOf(deletedIds).toArray())
        .filter((item) => !item.deleted)
        .map((item) => ({ ...touchedMedia(item, session, at, TOMBSTONE_PATH), deleted: true }));
      for (const item of media) {
        changes.push({
          store: 'media',
          recordId: item.id,
          path: TOMBSTONE_PATH,
          before: false,
          after: true,
        });
      }
      await db.media.bulkPut(media);
      const written = [...records.values()];
      await this.#writeStep(row.projectId, written, changes, at);
      return {
        ok: true,
        deleted: written.filter((record) => record.deleted),
        unlisted: written.filter((record) => !record.deleted),
      };
    });
  }

  /**
   * Moves every link that blocks deleting `recordId` to `toRecordId`, a live record of the same
   * class, or clears them all when it is `undefined`: references swap or drop the ID, ports move
   * to the other Network or become unassigned, and switch ports are unlinked (DECISIONS › Switch
   * port links and deletes). A parent's children link is left. One transaction and one undo step;
   * a validation error in any changed record stops it all.
   */
  async reassign(recordId: string, toRecordId: string | undefined): Promise<ReassignResult> {
    const { db, session } = this.#context;
    this.#requireUserName();
    return db.transaction('rw', this.#writeTables(), async (): Promise<ReassignResult> => {
      const row = await this.#stored(recordId);
      if (row.deleted) throw new Error(`Record ${recordId} is deleted`);
      if (toRecordId !== undefined) {
        const target = await this.#stored(toRecordId);
        if (target.deleted || target.classId !== row.classId || target.id === row.id) {
          throw new Error(
            `Cannot reassign ${recordId} to ${toRecordId}: not another live ${row.classId}`,
          );
        }
      }
      const { referencedBy } = await this.#links.references(recordId);
      const at = session.now();
      const records = new Map<string, RecordRow>();
      const changes: StepChange[] = [];
      const blocking = referencedBy.filter((ref) => ref.blocksDelete);
      await this.#rewrite(records, changes, blocking, toRecordId, at);
      const changed = [...records.values()];
      const errors: RecordIssue[] = [];
      const warnings: RecordIssue[] = [];
      for (const record of changed) {
        const { definition } = await this.#settings.effectiveDefinition(record.classId);
        const result = await this.#checks.values(definition, record.id, recordValues(record));
        errors.push(...result.errors);
        warnings.push(...result.warnings);
      }
      if (errors.length > 0) return { ok: false, errors, warnings };
      if (changed.length > 0) await this.#writeStep(row.projectId, changed, changes, at);
      return { ok: true, changed, warnings };
    });
  }

  /**
   * One page of the live records of `classId` in `projectId`, as summaries in natural name order
   * (DECISIONS › List sort), ties by ID: the first page, or the one after row `after` (the last
   * row of the page before). One indexed range query, never whole records, and as fast deep in a
   * list as at its top (an offset would step over every earlier row).
   */
  async summaryPage(
    projectId: string,
    classId: string,
    {
      after,
      limit = 50,
    }: { readonly after?: Pick<SummaryRow, 'sortKey' | 'id'>; readonly limit?: number } = {},
  ): Promise<SummaryRow[]> {
    // A shorter array sorts before every longer one it starts, and maxKey after any string, so
    // these bounds cover exactly the class (IndexedDB refuses two min/max keys in a row).
    const from =
      after === undefined ? [projectId, classId] : [projectId, classId, after.sortKey, after.id];
    return this.#context.db.summaries
      .where('[projectId+classId+sortKey+id]')
      .between(from, [projectId, classId, Dexie.maxKey], after === undefined, true)
      .limit(limit)
      .toArray();
  }

  /**
   * The summaries of `classId` in `projectId` that pass every one of `filters`, in natural order
   * (see `readFilteredSummaries`). Read whole: filtered lists are not paged.
   */
  async filteredSummaries(
    projectId: string,
    classId: string,
    filters: readonly ListFilter[],
  ): Promise<SummaryRow[]> {
    return readFilteredSummaries(this.#context.db, projectId, classId, filters);
  }

  /** What the list cards of `rows` show beyond their summaries (see `readCardFacts`), by ID. */
  async cardFacts(rows: readonly SummaryRow[]): Promise<Map<string, CardFacts>> {
    return readCardFacts(this.#context.db, rows);
  }

  /**
   * The summaries of the records placed in Area `areaId` (its own field, or their parent's), every
   * class, in natural order of name. Sub-Areas are not placed in their parent this way.
   */
  async summariesInArea(projectId: string, areaId: string): Promise<SummaryRow[]> {
    const rows = await this.#context.db.summaries
      .where('[projectId+areaId]')
      .equals([projectId, areaId])
      .toArray();
    return rows.sort(compareNaturally);
  }

  /**
   * Record counts per class and completion of a Project (`scopeId` = the project ID), Area or
   * Panel. Empty when no record is in it.
   */
  async rollup(projectId: string, scopeId: string = projectId): Promise<RollupRow> {
    return rollupOf(this.#context.db, scopeId, projectId);
  }

  /**
   * Writes a confirmed import into `projectId` (Phase 4 C5). Blobs go first, in transactions of
   * about `batchBytes`, and a key already stored is kept (blobs are never changed, so a stopped
   * import leaves at most unused blobs). Each blob is copied into memory before it is stored: on
   * an iPhone, storing a slice of a large export part fails with "Error preparing Blob/File data"
   * (export check, 2026-12-12). `onProgress` is called after each batch. Then records, media items
   * and custom field definitions are written in one transaction with the project's derived stores
   * rebuilt, so a failure leaves them as they were. The project's undo history is cleared: an
   * import is not an undo step and earlier steps may no longer apply (DECISIONS › Import and undo).
   */
  async applyImport(
    projectId: string,
    writes: ImportWrites,
    { onProgress, batchBytes = APPLY_BATCH_BYTES }: ApplyImportOptions = {},
  ): Promise<void> {
    const { db } = this.#context;
    const keys = writes.blobs.map(([key]) => key);
    const stored = new Set(await db.blobs.where(':id').anyOf(keys).primaryKeys());
    const todo = writes.blobs.filter(([key]) => !stored.has(key));
    const total = todo.reduce((sum, [, blob]) => sum + blob.size, 0);
    let done = 0;
    let batch: BlobRow[] = [];
    let pending = 0;
    const flush = async () => {
      if (batch.length === 0) return;
      await db.blobs.bulkPut(batch);
      done += pending;
      batch = [];
      pending = 0;
      onProgress?.({ bytes: done, total });
    };
    for (const [key, blob] of todo) {
      batch.push({ key, blob: await copiedBlob(blob) });
      pending += blob.size;
      if (pending >= batchBytes) await flush();
    }
    await flush();
    await db.transaction('rw', [...derivedTables(db), db.history], async () => {
      await db.records.bulkPut([...writes.records]);
      await db.media.bulkPut([...writes.media]);
      await db.userAttributes.bulkPut(
        Object.entries(writes.attributes).map(([classId, attributes]) => ({ classId, attributes })),
      );
      await db.history
        .where('[projectId+seq]')
        .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey])
        .delete();
      await rebuildProject(this.#settings.derivedContext(), projectId);
    });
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
   * before, newest first. Returns the records changed (for a media-only step such as a caption,
   * the records whose media changed); none when there is nothing to undo.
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
      const media = new Map<string, MediaRow>();
      for (const entry of ordered) {
        const value = direction === 'undo' ? entry.before : entry.after;
        if (entry.store === 'media') {
          media.set(entry.recordId, await this.#mediaChange(media, entry, value, at));
        } else {
          await this.#change(changed, [], entry.recordId, entry.fieldPath, () => value, at);
        }
      }
      const records = [...changed.values()];
      await db.media.bulkPut([...media.values()]);
      await db.records.bulkPut(records);
      await this.#putDerived(records);
      await db.history.bulkPut(stepRows.map((r) => ({ ...r, undone: direction === 'undo' })));
      // A media-only step (a caption) changes no record; its records are reported as affected.
      const owners = [...new Set([...media.values()].map((item) => item.recordId))].filter(
        (id) => !changed.has(id),
      );
      const affected = await Promise.all(owners.map((id) => this.#stored(id)));
      return [...records, ...affected];
    });
  }

  /**
   * Sets `path` of record `recordId` (from `records`, else stored) to what `after` gives from its
   * current values, stamped `at`, keeping the result in `records` and the change in `changes`.
   * The tombstone path sets `deleted`.
   */
  async #change(
    records: Map<string, RecordRow>,
    changes: StepChange[],
    recordId: string,
    path: string,
    after: (values: Readonly<Record<string, unknown>>) => unknown,
    at: string,
  ): Promise<void> {
    const current = records.get(recordId) ?? (await this.#stored(recordId));
    const values = recordValues(current);
    const touched = this.#touched(current, at, [path]);
    const value = after(values);
    if (path === TOMBSTONE_PATH) {
      changes.push({ recordId, path, before: current.deleted, after: value });
      records.set(recordId, { ...touched, deleted: value === true });
      return;
    }
    changes.push({ recordId, path, before: valueAtPath(values, path), after: value });
    records.set(recordId, { ...touched, ...splitRecordValues(withValueAt(values, path, value)) });
  }

  /**
   * Media item `entry.recordId` (from `media`, else stored) with `entry.fieldPath` (its tombstone
   * or caption) set to `value` and stamped `at`.
   */
  async #mediaChange(
    media: ReadonlyMap<string, MediaRow>,
    entry: HistoryRow,
    value: unknown,
    at: string,
  ): Promise<MediaRow> {
    const { db, session } = this.#context;
    const current = media.get(entry.recordId) ?? (await db.media.get(entry.recordId));
    if (current === undefined) throw new Error(`No media item ${entry.recordId}`);
    const touched = touchedMedia(current, session, at, entry.fieldPath);
    if (entry.fieldPath === TOMBSTONE_PATH) return { ...touched, deleted: value === true };
    if (entry.fieldPath === 'caption') return { ...touched, caption: String(value) };
    throw new Error(`Media items have no path ${entry.fieldPath}`);
  }

  /** Moves each of `links` to `to`, or clears it (see `rewriteLink`), through {@link #change}. */
  async #rewrite(
    records: Map<string, RecordRow>,
    changes: StepChange[],
    links: readonly Reference[],
    to: string | undefined,
    at: string,
  ): Promise<void> {
    for (const link of links) {
      const rewrite = (values: Readonly<Record<string, unknown>>) => rewriteLink(values, link, to);
      await this.#change(records, changes, link.recordId, link.fromPath, rewrite, at);
    }
  }

  /** `row` with its update stamps and the stamps of `paths` set to `at`. */
  #touched(row: RecordRow, at: string, paths: readonly string[]): RecordRow {
    const { session } = this.#context;
    return {
      ...row,
      updatedAt: at,
      updatedBy: session.userName,
      deviceId: session.deviceId,
      stamps: { ...row.stamps, ...Object.fromEntries(paths.map((path) => [path, at])) },
    };
  }

  /**
   * Writes `records`, what is derived from them, and `changes` as one new undo step of
   * `projectId` (dropping the redo list and the oldest steps). Call inside a transaction over
   * {@link #writeTables}.
   */
  async #writeStep(
    projectId: string,
    records: readonly RecordRow[],
    changes: readonly StepChange[],
    at: string,
  ): Promise<void> {
    const { db, session } = this.#context;
    await db.records.bulkPut([...records]);
    await this.#putDerived(records);
    await this.#clearRedo(projectId);
    const step = session.newId();
    await db.history.bulkAdd(
      changes.map((c) => ({
        projectId,
        step,
        ...(c.store === undefined ? {} : { store: c.store }),
        recordId: c.recordId,
        fieldPath: c.path,
        before: c.before,
        after: c.after,
        at,
      })),
    );
    await this.#trimHistory(projectId);
  }

  /** The stored record `id`, checked and migrated; a missing one is an error. */
  async #stored(id: string): Promise<RecordRow> {
    const stored = await this.#context.db.records.get(id);
    if (stored === undefined) throw new Error(`No record ${id}`);
    return this.#migrated(checkedRecord(stored));
  }

  /** Every store a record write touches: records, derived stores, history, media and blobs. */
  #writeTables() {
    const { db } = this.#context;
    return [...derivedTables(db), db.history, db.media, db.blobs];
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

/** The media writes of a change that has none. */
const NO_MEDIA: MediaWrite = { media: [], blobs: [], changes: [] };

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
