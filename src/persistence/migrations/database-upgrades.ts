/**
 * Database upgrades: for a database version whose stored rows must change (not only its indexes),
 * the function Dexie runs once, inside the upgrade transaction, when an older database opens.
 * Add one here with the new entry in `DATABASE_VERSIONS`, plus a fixture of the old version's data
 * (see `__fixtures__`); the migration tests fail until the fixture exists.
 *
 * @packageDocumentation
 */
import type { Transaction } from 'dexie';

/** Rewrites stored rows for one database version. Runs inside Dexie's upgrade transaction. */
export type DatabaseUpgrade = (transaction: Transaction) => Promise<void>;

/** Database version → its upgrade. Version 1 is the first, so there are none yet. */
export const DATABASE_UPGRADES: Readonly<Record<number, DatabaseUpgrade>> = {};
