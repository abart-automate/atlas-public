/**
 * Schema versioning: each class has a version, bumped on every structural change (a field path
 * removed or its type changed), and each bump comes with a data migration: a pure function from a
 * record's data at one version to the next. Records and old exports are migrated step by step to
 * the current version when loaded or imported.
 *
 * @packageDocumentation
 */
import type { ClassShape } from './class-registry.ts';
import { shapeBreaks } from './class-registry.ts';
import type { ClassDefinition } from './define-class.ts';

/** Turns a record's data at one class version into data at the next. Pure: never mutates. */
export type DataMigration = (
  data: Readonly<Record<string, unknown>>,
) => Readonly<Record<string, unknown>>;

/** Class ID → from-version → the migration to from-version + 1. */
export type MigrationRegistry = Readonly<Record<string, Readonly<Record<number, DataMigration>>>>;

/**
 * Every problem with `migrations` for `classes`: a class missing the migration from any earlier
 * version, or a migration for a class or version that does not exist.
 */
export function migrationProblems(
  classes: readonly ClassDefinition[],
  migrations: MigrationRegistry,
): string[] {
  const problems: string[] = [];
  const byId = new Map(classes.map((definition) => [definition.id, definition]));
  for (const definition of classes) {
    const steps = migrations[definition.id] ?? {};
    for (let from = 1; from < definition.version; from += 1) {
      if (steps[from] === undefined) {
        problems.push(
          `${definition.id}: no migration from version ${String(from)} to ${String(from + 1)}`,
        );
      }
    }
  }
  for (const [classId, steps] of Object.entries(migrations)) {
    const definition = byId.get(classId);
    if (definition === undefined) {
      problems.push(`${classId}: migrations for a class that does not exist`);
      continue;
    }
    for (const from of Object.keys(steps).map(Number)) {
      if (!Number.isInteger(from) || from < 1 || from >= definition.version) {
        problems.push(`${classId}: migration from version ${String(from)}, which is not earlier`);
      }
    }
  }
  return problems;
}

/**
 * How `current` breaks versioning against the `shipped` snapshot: a class whose version went down,
 * or one changed structurally (see {@link shapeBreaks}) without a version bump.
 */
export function versionProblems(
  shipped: Readonly<Record<string, ClassShape>>,
  current: Readonly<Record<string, ClassShape>>,
): string[] {
  const problems: string[] = [];
  for (const [classId, shape] of Object.entries(shipped)) {
    const now = current[classId];
    if (now === undefined) continue;
    if (now.version < shape.version) {
      problems.push(`${classId}: version went down from ${String(shape.version)}`);
    } else if (now.version === shape.version) {
      const breaks = shapeBreaks({ [classId]: shape }, { [classId]: now });
      problems.push(...breaks.map((change) => `${change} without a version bump`));
    }
  }
  return problems;
}

/** The result of migrating a record's data. */
export type MigrationResult =
  | { readonly ok: true; readonly data: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly reason: string };

/**
 * `data`, written at class version `fromVersion`, migrated step by step to `definition`'s version.
 * Data from a newer version than the app knows cannot be read, so it is refused rather than
 * guessed at; the app must be updated first.
 */
export function migrateData(
  definition: ClassDefinition,
  migrations: MigrationRegistry,
  data: Readonly<Record<string, unknown>>,
  fromVersion: number,
): MigrationResult {
  if (fromVersion > definition.version) {
    return {
      ok: false,
      reason:
        `${definition.id} data is from version ${String(fromVersion)}, newer than this app's ` +
        String(definition.version),
    };
  }
  let migrated = data;
  for (let from = fromVersion; from < definition.version; from += 1) {
    const step = migrations[definition.id]?.[from];
    if (step === undefined) {
      return { ok: false, reason: `${definition.id}: no migration from version ${String(from)}` };
    }
    migrated = step(migrated);
  }
  return { ok: true, data: migrated };
}
