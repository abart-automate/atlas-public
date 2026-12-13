/**
 * The IndexedDB database: its stores, their indexes and the rows they hold.
 *
 * Database versions are append-only: a shipped version is never edited. A schema change adds a
 * new entry to {@link DATABASE_VERSIONS}, with an upgrade in `migrations/database-upgrades.ts`
 * when stored rows must change, and a fixture of the old version's data for the migration tests.
 *
 * @packageDocumentation
 */
import Dexie, { type DexieOptions, type EntityTable } from 'dexie';
import type { Completion, LinkKind, MediaItem, RecordEnvelope } from '../domain/index.ts';
import { DATABASE_UPGRADES, type DatabaseUpgrade } from './migrations/database-upgrades.ts';

/** Every saved record, whatever its class. Tombstoned records stay (`deleted: true`). */
export type RecordRow = RecordEnvelope;

/** One row per live record: what lists, sort and filter read, so they never load whole records. */
export interface SummaryRow {
  readonly id: string;
  readonly projectId: string;
  readonly classId: string;
  readonly name: string;
  /** The name's natural sort key (see `naturalSortKey`): lists page through it in order. */
  readonly sortKey: string;
  /** The start of its description, for its list card (see `summaryDescription`); absent if blank. */
  readonly description?: string;
  readonly areaId?: string;
  readonly panelId?: string;
  /**
   * The record whose children field holds this one (a Card's Controller). A child sits where its
   * parent does, and its items count in its parent's completion.
   */
  readonly parentId?: string;
  /** Required items done and in total; a parent's include its children's. */
  readonly completion: Completion;
  /** Key of the thumbnail lists show: the first image's (DECISIONS › Summary thumbnail). */
  readonly thumbKey?: string;
  /** Values of the class's chosen list columns, keyed by field path. */
  readonly columns: Readonly<Record<string, unknown>>;
}

/**
 * One link from a record to another, derived from the linking record's values and stored once
 * (the other side is found through the `toRecordId` index). Covers every kind of link, so finding
 * what refers to a record is one query (DECISIONS › Links store).
 */
export interface LinkRow {
  /** `fromRecordId|fromPath|fromRowId|toRecordId|toPortId`, empty parts left blank. */
  readonly id: string;
  readonly projectId: string;
  readonly kind: LinkKind;
  readonly fromRecordId: string;
  /** Path of the linking field, such as `panel` or `switchPorts`. */
  readonly fromPath: string;
  /** For a switch port, the ID of the port row that holds the link. */
  readonly fromRowId?: string;
  readonly toRecordId: string;
  /** For a switch port, the ID of the linked port on the other record. */
  readonly toPortId?: string;
}

/** Record counts per class and completion of a Project, Area or Panel. */
export interface RollupRow {
  /** ID of the Project, Area or Panel record. */
  readonly scopeId: string;
  readonly projectId: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly completion: Completion;
}

/**
 * One path change, for undo and redo. Rows of one user step (a field change and the defaults it
 * filled, or a whole cascade delete) share a `step` and are undone together.
 */
export interface HistoryRow {
  /** Order of the change; given by the database. */
  readonly seq?: number;
  readonly projectId: string;
  readonly step: string;
  /** `media` when the change is to a media item (its tombstone or caption); absent for records. */
  readonly store?: 'media';
  /** The record's ID, or the media item's when `store` is `media`. */
  readonly recordId: string;
  readonly fieldPath: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly at: string;
  /** Set while the step is undone (on the redo list). Undone steps are always the newest. */
  readonly undone?: boolean;
}

/** One photo, video or audio clip; its record's media slot lists its ID (tombstones stay). */
export type MediaRow = MediaItem;

/**
 * One stored file: a media item's original, byte for byte, or its thumbnail. Kept apart from the
 * media rows so lists and checks never load file bytes.
 */
export interface BlobRow {
  readonly key: string;
  readonly blob: Blob;
}

/**
 * One staged piece of an export's ZIP part, written while the part is made so the part is never
 * whole in memory (DECISIONS › Export parts). Deleted once the export is done or abandoned.
 */
export interface ExportStagingRow {
  /** `<exportId>/<part>/<piece>`, zero-padded so pieces sort in order. */
  readonly key: string;
  readonly exportId: string;
  readonly blob: Blob;
}

/** One setting, such as a required override (`classId.fieldPath`), the user name or the theme. */
export interface SettingRow {
  readonly key: string;
  readonly value: unknown;
}

/** The user attribute definitions of one class, in display order; checked when applied. */
export interface UserAttributesRow {
  readonly classId: string;
  readonly attributes: readonly unknown[];
}

/** One database version: Dexie store definitions (primary key first, then indexes). */
export interface DatabaseVersion {
  readonly version: number;
  readonly stores: Readonly<Record<string, string>>;
}

/**
 * Every database version, oldest first. Append-only: never edit a shipped entry.
 *
 * Indexes serve the Phase 2 queries: records and summaries by project and class, summaries by
 * Area and Panel for filters, links by either end (references and the switch port picker),
 * roll-ups by project, and history in order per project and by record. Version 2 adds media
 * items by project, by record and by record slot, and blobs by key. Version 3 adds summaries in
 * natural name order per class (ties by ID), for list pages that start after the last row
 * shown.
 */
export const DATABASE_VERSIONS: readonly DatabaseVersion[] = [
  {
    version: 1,
    stores: {
      records: 'id, projectId, [projectId+classId]',
      summaries: 'id, [projectId+classId], [projectId+areaId], [projectId+panelId]',
      links: 'id, projectId, fromRecordId, toRecordId, [toRecordId+toPortId]',
      rollups: 'scopeId, projectId',
      history: '++seq, [projectId+seq], recordId',
      settings: 'key',
      userAttributes: 'classId',
    },
  },
  {
    // Phase 3: media items, and the blob store for originals and thumbnails.
    version: 2,
    stores: {
      records: 'id, projectId, [projectId+classId]',
      summaries: 'id, [projectId+classId], [projectId+areaId], [projectId+panelId]',
      links: 'id, projectId, fromRecordId, toRecordId, [toRecordId+toPortId]',
      rollups: 'scopeId, projectId',
      history: '++seq, [projectId+seq], recordId',
      settings: 'key',
      userAttributes: 'classId',
      media: 'id, projectId, recordId, [recordId+slotPath]',
      blobs: 'key',
    },
  },
  {
    // Lists in natural name order, a page at a time (DECISIONS › List sort). The upgrade fills
    // in each summary's sort key.
    version: 3,
    stores: {
      records: 'id, projectId, [projectId+classId]',
      summaries:
        'id, [projectId+classId], [projectId+areaId], [projectId+panelId], [projectId+classId+sortKey+id]',
      links: 'id, projectId, fromRecordId, toRecordId, [toRecordId+toPortId]',
      rollups: 'scopeId, projectId',
      history: '++seq, [projectId+seq], recordId',
      settings: 'key',
      userAttributes: 'classId',
      media: 'id, projectId, recordId, [recordId+slotPath]',
      blobs: 'key',
    },
  },
  {
    // Export parts staged in pieces while they are written (DECISIONS › Export parts).
    version: 4,
    stores: {
      records: 'id, projectId, [projectId+classId]',
      summaries:
        'id, [projectId+classId], [projectId+areaId], [projectId+panelId], [projectId+classId+sortKey+id]',
      links: 'id, projectId, fromRecordId, toRecordId, [toRecordId+toPortId]',
      rollups: 'scopeId, projectId',
      history: '++seq, [projectId+seq], recordId',
      settings: 'key',
      userAttributes: 'classId',
      media: 'id, projectId, recordId, [recordId+slotPath]',
      blobs: 'key',
      exportStaging: 'key, exportId',
    },
  },
  {
    // List cards show each record's description (DECISIONS › List cards). The upgrade adds it to
    // every summary.
    version: 5,
    stores: {
      records: 'id, projectId, [projectId+classId]',
      summaries:
        'id, [projectId+classId], [projectId+areaId], [projectId+panelId], [projectId+classId+sortKey+id]',
      links: 'id, projectId, fromRecordId, toRecordId, [toRecordId+toPortId]',
      rollups: 'scopeId, projectId',
      history: '++seq, [projectId+seq], recordId',
      settings: 'key',
      userAttributes: 'classId',
      media: 'id, projectId, recordId, [recordId+slotPath]',
      blobs: 'key',
      exportStaging: 'key, exportId',
    },
  },
];

/** The database name, one for every project (DECISIONS › Databases). */
export const DATABASE_NAME = 'controls-atlas';

/** The versions a database is opened with, and their upgrades. Tests add trial versions. */
export interface DatabaseSchema {
  readonly versions: readonly DatabaseVersion[];
  readonly upgrades: Readonly<Record<number, DatabaseUpgrade>>;
}

/** The shipped database versions and upgrades. */
export const DATABASE_SCHEMA: DatabaseSchema = {
  versions: DATABASE_VERSIONS,
  upgrades: DATABASE_UPGRADES,
};

/** The Controls Atlas database, with every version applied. */
export class AtlasDatabase extends Dexie {
  declare readonly records: EntityTable<RecordRow, 'id'>;
  declare readonly summaries: EntityTable<SummaryRow, 'id'>;
  declare readonly links: EntityTable<LinkRow, 'id'>;
  declare readonly rollups: EntityTable<RollupRow, 'scopeId'>;
  declare readonly history: EntityTable<HistoryRow, 'seq'>;
  declare readonly settings: EntityTable<SettingRow, 'key'>;
  declare readonly userAttributes: EntityTable<UserAttributesRow, 'classId'>;
  declare readonly media: EntityTable<MediaRow, 'id'>;
  declare readonly blobs: EntityTable<BlobRow, 'key'>;
  declare readonly exportStaging: EntityTable<ExportStagingRow, 'key'>;

  /**
   * Opens (lazily) the database called `name`. Tests pass fake-indexeddb through `options`, and
   * may open it at an older version, or with a trial one, through `schema`.
   */
  constructor(
    name: string = DATABASE_NAME,
    options?: DexieOptions,
    schema: DatabaseSchema = DATABASE_SCHEMA,
  ) {
    super(name, options);
    for (const { version, stores } of schema.versions) {
      const declared = this.version(version).stores(stores);
      const upgrade = schema.upgrades[version];
      if (upgrade !== undefined) declared.upgrade(upgrade);
    }
  }
}
