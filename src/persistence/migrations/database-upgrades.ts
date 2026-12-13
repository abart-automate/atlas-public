/**
 * Database upgrades: for a database version whose stored rows must change (not only its indexes),
 * the function Dexie runs once, inside the upgrade transaction, when an older database opens.
 * Add one here with the new entry in `DATABASE_VERSIONS`, plus a fixture of the old version's data
 * (see `__fixtures__`); the migration tests fail until the fixture exists.
 *
 * @packageDocumentation
 */
import type { Transaction } from 'dexie';
import {
  naturalSortKey,
  recordKeys,
  recordValues,
  type RecordEnvelope,
} from '../../domain/index.ts';
import { summaryDescription } from '../summaries.ts';

/** Rewrites stored rows for one database version. Runs inside Dexie's upgrade transaction. */
export type DatabaseUpgrade = (transaction: Transaction) => Promise<void>;

/** Database version → its upgrade. */
export const DATABASE_UPGRADES: Readonly<Record<number, DatabaseUpgrade>> = {
  /** Version 3: every summary gets its name's natural sort key, for list pages. */
  3: async (transaction) => {
    await transaction
      .table('summaries')
      .toCollection()
      .modify((row: { name?: unknown; sortKey?: string }) => {
        row.sortKey = naturalSortKey(typeof row.name === 'string' ? row.name : '');
      });
  },
  /** Version 5: every summary gets its record's description, for list cards. */
  5: async (transaction) => {
    const records = new Map(
      ((await transaction.table('records').toArray()) as RecordEnvelope[]).map((r) => [r.id, r]),
    );
    await transaction
      .table('summaries')
      .toCollection()
      .modify((row: { id: string; description?: string }) => {
        const record = records.get(row.id);
        const description =
          record === undefined ? undefined : recordKeys(recordValues(record)).description;
        if (description === undefined) delete row.description;
        else row.description = summaryDescription(description);
      });
  },
};
