/**
 * Data migrations for the shipped classes. When a class's version is bumped for a structural
 * change, add the migration from the previous version here; a test fails until it exists.
 *
 * @packageDocumentation
 */
import type { MigrationRegistry } from '../schema/migrations.ts';

/** Every shipped data migration. Every class is at version 1, so there are none yet. */
export const MIGRATIONS: MigrationRegistry = {};
