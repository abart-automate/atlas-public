/**
 * The frozen export fixtures (Phase 4 F4, gate G2): every format version keeps a fixture written
 * once by `scripts/make-export-fixture.ts`, and this app must import each of them, now and in every
 * later version. A fixture is never regenerated or edited: its SHA-256 is pinned here.
 */
import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from '../persistence/__fixtures__/test-database.ts';
import type { AtlasDatabase } from '../persistence/database.ts';
import { RecordRepository } from '../persistence/record-repository.ts';
import { applyImport } from './apply-import.ts';
import { dryRun } from './dry-run.ts';
import { EXPORT_FORMAT_VERSION } from './format/export-format.ts';
import { sha256Hex } from './json-export.ts';
import { migrateImport } from './migrate-import.ts';
import { readImport, type PickedFile } from './read-import.ts';

/** One exported file, as written: text (JSON export) or base64 bytes (ZIP part). */
interface FixtureFile {
  readonly name: string;
  readonly text?: string;
  readonly base64?: string;
}

/** An export fixture file: the exports one format version wrote. */
interface ExportFixture {
  readonly formatVersion: number;
  readonly exports: {
    readonly projectJson: { readonly files: readonly FixtureFile[] };
    readonly projectZip: { readonly files: readonly FixtureFile[] };
    readonly areaJson: { readonly files: readonly FixtureFile[] };
  };
}

/** SHA-256 of each fixture as parsed and stringified again: changes if anyone edits one. */
const FROZEN: Readonly<Record<number, string>> = {
  1: '5aeaa3256d1f26af3f17d59c31aba20d741f8bb1a0a67547493722ddee9bd5a0',
};

const files = import.meta.glob<ExportFixture>('./__fixtures__/export-v*.json', {
  eager: true,
  import: 'default',
});
const FIXTURES = Object.values(files).sort((a, b) => a.formatVersion - b.formatVersion);

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const repositoryOn = (db: AtlasDatabase) =>
  new RecordRepository({ db, session: testSession(), ...schema });

function picked(file: FixtureFile): PickedFile {
  if (file.text !== undefined) return { name: file.name, blob: new Blob([file.text]) };
  const binary = atob(file.base64 ?? '');
  return { name: file.name, blob: new Blob([Uint8Array.from(binary, (c) => c.charCodeAt(0))]) };
}

/** Reads, migrates and dry-runs `exported` against `db`, and applies it when ready. */
async function imported(db: AtlasDatabase, exported: { readonly files: readonly FixtureFile[] }) {
  const read = await readImport(exported.files.map(picked));
  if (!read.ok) throw new Error(JSON.stringify(read.problems));
  const migrated = migrateImport(read.value.data, schema);
  if (!migrated.ok) throw new Error(JSON.stringify(migrated.problems));
  const run = await dryRun(db, schema, { ...read.value, data: migrated.data });
  expect(run.problems).toEqual([]);
  expect(run.errors).toEqual([]);
  expect(run.ready).toBe(true);
  await applyImport(repositoryOn(db), run);
  return { manifest: read.value.manifest, run };
}

describe('frozen export fixtures', () => {
  it('has a fixture for every format version, each unchanged since it was frozen', async () => {
    expect(FIXTURES.map((fixture) => fixture.formatVersion)).toEqual(
      Array.from({ length: EXPORT_FORMAT_VERSION }, (_, i) => i + 1),
    );
    for (const fixture of FIXTURES) {
      expect(await sha256Hex(JSON.stringify(fixture))).toBe(FROZEN[fixture.formatVersion]);
    }
  });

  describe.each(FIXTURES.map((fixture) => [fixture.formatVersion, fixture] as const))(
    'format v%i',
    (_, fixture) => {
      it('imports the ZIP export into an empty phone: every record, media item and file', async () => {
        const db = testDatabase();
        const { manifest, run } = await imported(db, fixture.exports.projectZip);
        expect(fixture.exports.projectZip.files.length).toBeGreaterThan(1);
        expect(await db.records.count()).toBe(manifest.counts.records);
        expect(await db.media.count()).toBe(manifest.counts.mediaItems);
        expect(await db.blobs.count()).toBe(manifest.counts.mediaFiles);
        expect(run.media.notIncluded).toBe(0);
        expect(await db.userAttributes.count()).toBeGreaterThan(0);
        expect(await repositoryOn(db).checkDerived(manifest.project.id)).toEqual([]);
        // Importing it again changes nothing.
        const again = await imported(db, fixture.exports.projectZip);
        expect(again.run.records).toEqual([]);
        expect(again.run.media.added).toBe(0);
      });

      it('imports the JSON export, media without bytes, and the ZIP then adds the bytes', async () => {
        const db = testDatabase();
        const { manifest, run } = await imported(db, fixture.exports.projectJson);
        expect(manifest.media).toBe('none');
        expect(await db.records.count()).toBe(manifest.counts.records);
        expect(run.media.notIncluded).toBeGreaterThan(0);
        expect(await db.blobs.count()).toBe(0);
        const zip = await imported(db, fixture.exports.projectZip);
        expect(zip.run.records).toEqual([]);
        expect(await db.blobs.count()).toBe(zip.manifest.counts.mediaFiles);
        expect(await repositoryOn(db).checkDerived(manifest.project.id)).toEqual([]);
      });

      it('imports the Area export on its own, and into a phone holding the project changes nothing', async () => {
        const alone = testDatabase();
        const { manifest } = await imported(alone, fixture.exports.areaJson);
        expect(manifest.scope.kind).toBe('area');
        expect(await alone.records.count()).toBe(manifest.counts.records);
        expect(await repositoryOn(alone).checkDerived(manifest.project.id)).toEqual([]);

        const full = testDatabase();
        const project = await imported(full, fixture.exports.projectZip);
        expect(manifest.counts.records).toBeLessThan(project.manifest.counts.records);
        const area = await imported(full, fixture.exports.areaJson);
        expect(area.run.records).toEqual([]);
        expect(area.run.media.added).toBe(0);
      });
    },
  );
});
