/**
 * `node scripts/make-database-fixture.ts <output path>`: builds the fixture project
 * (`fixture-project.ts`) and writes every store as a database fixture for the migration tests. Blobs are written
 * as `{ "$blob": base64, "type": mime }`, which the harness turns back into Blobs. Run it for the current database version, commit
 * the file as `database-v<N>.json`, and never regenerate it after: it stands for real devices.
 *
 * @packageDocumentation
 */
import { writeFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
import { AtlasDatabase } from '../src/persistence/database.ts';
import { buildFixtureProject } from './fixture-project.ts';

const out = process.argv[2];
if (out === undefined) throw new Error('output path');
// fake-indexeddb/auto puts an in-memory IndexedDB on globalThis, which Dexie uses.
const db = new AtlasDatabase('fixture');
await buildFixtureProject(db);

/** A row with every Blob in it written as `{ $blob, type }`, for JSON. */
const encoded = async (value: unknown): Promise<unknown> => {
  if (value instanceof Blob) {
    const base64 = Buffer.from(await value.arrayBuffer()).toString('base64');
    return { $blob: base64, type: value.type };
  }
  if (Array.isArray(value)) return Promise.all(value.map(encoded));
  if (typeof value === 'object' && value !== null) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, inner]) => [key, await encoded(inner)] as const),
    );
    return Object.fromEntries(entries);
  }
  return value;
};
const stores: Record<string, unknown> = {};
for (const table of db.tables) stores[table.name] = await encoded(await table.toArray());
writeFileSync(out, JSON.stringify({ version: db.verno, stores }, null, 2) + '\n');
console.log(
  'written',
  Object.fromEntries(Object.entries(stores).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
);
