/**
 * The migration test harness: frozen stored data at every database version and every earlier
 * class version, and helpers to put it in a database as an older app left it. Fixtures are never
 * regenerated once committed: they are what a real device holds.
 *
 * - `database-v<N>.json`: every store of a database at version N (`scripts/make-database-fixture.ts`
 *   writes one for the current version; commit it before the next version is added). Blobs are
 *   written as `{ "$blob": base64, "type": mime }` and read back as Blobs.
 * - `classes/<classId>.v<N>.json`: record data samples of a class at version N, kept when the
 *   class's version is bumped.
 *
 * @packageDocumentation
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import {
  AtlasDatabase,
  DATABASE_NAME,
  DATABASE_SCHEMA,
  type DatabaseSchema,
} from '../../database.ts';

/** Every store of a database at one version, as rows. */
export interface DatabaseFixture {
  readonly version: number;
  readonly stores: Readonly<Record<string, readonly unknown[]>>;
}

/** Record data samples of one class at one version. */
export interface ClassFixture {
  readonly classId: string;
  readonly version: number;
  readonly samples: readonly Readonly<Record<string, unknown>>[];
}

const databaseFiles = import.meta.glob<unknown>('./database-v*.json', {
  eager: true,
  import: 'default',
});
const classFiles = import.meta.glob<unknown>('./classes/*.v*.json', {
  eager: true,
  import: 'default',
});

/** Every database fixture, oldest first. */
export const DATABASE_FIXTURES: readonly DatabaseFixture[] = Object.values(databaseFiles)
  .map(databaseFixture)
  .sort((a, b) => a.version - b.version);

/** Every class fixture, by class then version. */
export const CLASS_FIXTURES: readonly ClassFixture[] = Object.entries(classFiles)
  .map(([path, samples]) => classFixture(path, samples))
  .sort((a, b) => a.classId.localeCompare(b.classId) || a.version - b.version);

/**
 * A fresh fake IndexedDB holding `fixture` exactly as an app at its version wrote it: the
 * database is created at that version (of `schema`), filled and closed. Opening it again with a
 * newer schema runs the upgrades.
 */
export async function seeded(
  fixture: DatabaseFixture,
  schema: DatabaseSchema = DATABASE_SCHEMA,
): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const old = new AtlasDatabase(
    DATABASE_NAME,
    { indexedDB: factory, IDBKeyRange },
    { versions: schema.versions.filter((v) => v.version <= fixture.version), upgrades: {} },
  );
  await old.open();
  await old.transaction('rw', old.tables, async () => {
    for (const [store, rows] of Object.entries(fixture.stores)) {
      await old.table(store).bulkAdd([...rows]);
    }
  });
  old.close();
  return factory;
}

/** The database in `factory`, opened with `schema` (the shipped one by default). */
export function reopened(factory: IDBFactory, schema: DatabaseSchema = DATABASE_SCHEMA) {
  return new AtlasDatabase(DATABASE_NAME, { indexedDB: factory, IDBKeyRange }, schema);
}

function databaseFixture(value: unknown): DatabaseFixture {
  if (!isObject(value) || typeof value['version'] !== 'number' || !isObject(value['stores'])) {
    throw new Error('A database fixture needs a version and stores');
  }
  const stores: Record<string, readonly unknown[]> = {};
  for (const [name, rows] of Object.entries(value['stores'])) {
    if (!Array.isArray(rows)) throw new Error(`Store ${name} of a fixture must be a list`);
    stores[name] = rows.map(withBlobs);
  }
  return { version: value['version'], stores };
}

function classFixture(path: string, value: unknown): ClassFixture {
  const match = /\/([A-Za-z0-9]+)\.v(\d+)\.json$/.exec(path);
  if (match?.[1] === undefined || match[2] === undefined)
    throw new Error(`Bad fixture name ${path}`);
  if (!Array.isArray(value) || !value.every(isObject)) {
    throw new Error(`${path} must be a list of record data objects`);
  }
  return { classId: match[1], version: Number(match[2]), samples: value };
}

/** `value` with every `{ $blob, type }` turned back into the Blob it stands for. */
function withBlobs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withBlobs);
  if (!isObject(value)) return value;
  const { $blob: base64, type } = value;
  if (typeof base64 === 'string' && typeof type === 'string' && Object.keys(value).length === 2) {
    return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type });
  }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withBlobs(inner)]));
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
