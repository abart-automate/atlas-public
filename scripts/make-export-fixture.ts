/**
 * `node scripts/make-export-fixture.ts <output path>`: builds the fixture project
 * (`fixture-project.ts`), adds its project record, a Power and a Safety Circuit, and a device outside Line 1, and writes the frozen export fixture for the
 * current format version: a JSON export of the project, a ZIP export of it in several parts, and a
 * JSON export of one Area. Each file is kept exactly as written: JSON exports as text, ZIP parts as
 * base64. Commit the file as `src/io/__fixtures__/export-v<N>.json` and never regenerate it: it
 * stands for exports already on people's phones and drives, which every later version must import.
 *
 * @packageDocumentation
 */
import { writeFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
import { CLASSES, MIGRATIONS } from '../src/domain/index.ts';
import { EXPORT_FORMAT_VERSION } from '../src/io/format/export-format.ts';
import { jsonExport } from '../src/io/json-export.ts';
import { zipExport } from '../src/io/zip-export.ts';
import { AtlasDatabase } from '../src/persistence/database.ts';
import { exportSnapshot, type SnapshotScope } from '../src/persistence/export-snapshot.ts';
import { buildFixtureProject, FIXTURE_PROJECT } from './fixture-project.ts';

const out = process.argv[2];
if (out === undefined) throw new Error('output path');
// fake-indexeddb/auto puts an in-memory IndexedDB on globalThis, which Dexie uses.
const db = new AtlasDatabase('export-fixture');
const { repository, save, ids } = await buildFixtureProject(db);
// Outside Line 1 and linked to nothing in it, so the Area export leaves it out.
await save('device', { name: 'Air compressor', area: [ids.plant] });
// The two classes the shared steps leave out, so every class is in the frozen data.
await save('power', { name: 'MCC-1 feed', area: [ids.line], panel: [ids.panel] });
await save('safetyCircuit', { name: 'E-stop loop 1', area: [ids.line] });
const project = { ...repository.newDraft(FIXTURE_PROJECT, 'project'), id: FIXTURE_PROJECT };
const saved = await repository.save({
  ...project,
  data: { ...project.data, name: 'Fixture Plant' },
});
if (!saved.ok) throw new Error(`project: ${JSON.stringify(saved.errors)}`);

const schema = { classes: CLASSES, migrations: MIGRATIONS };
const details = (n: number) => ({
  exportId: `0193b000-0000-7000-8000-00000000000${String(n)}`,
  appVersion: '0.0.0-fixture',
  exportedAt: `2026-12-13T09:0${String(n)}:00.000Z`,
  exportedBy: 'Fixture Tech',
  deviceId: 'fixture-device',
});
const snapshot = async (scope: SnapshotScope) => {
  const result = await exportSnapshot(db, schema, FIXTURE_PROJECT, scope);
  if (!result.ok) throw new Error(result.reason);
  if (result.snapshot.unreadable.length > 0) throw new Error('unreadable rows');
  return result.snapshot;
};

const projectJson = await jsonExport(await snapshot({ kind: 'project' }), details(1));
const zip = await zipExport({
  snapshot: await snapshot({ kind: 'project' }),
  details: details(2),
  readBlob: async (key) => (await db.blobs.get(key))?.blob,
  // Tiny parts, so the fixture has several: each part takes files until it passes this size.
  partBytes: 16,
});
if (zip.missing.length > 0) throw new Error('missing blobs');
const areaJson = await jsonExport(
  await snapshot({ kind: 'area', areaId: ids.line }),
  details(3),
  ids.line,
);

const count = zip.parts.length;
const pad = (n: number) => String(n).padStart(2, '0');
const fixture = {
  formatVersion: EXPORT_FORMAT_VERSION,
  note: 'Frozen: written once by scripts/make-export-fixture.ts. Never regenerate or edit.',
  exports: {
    projectJson: { files: [{ name: 'Fixture-Plant.atlas.json', text: projectJson.text }] },
    projectZip: {
      files: await Promise.all(
        zip.parts.map(async (part) => ({
          name: `Fixture-Plant-part-${pad(part.number)}-of-${pad(count)}.atlas.zip`,
          base64: Buffer.from(await part.blob.arrayBuffer()).toString('base64'),
        })),
      ),
    },
    areaJson: { files: [{ name: 'Fixture-Plant-Line-1.atlas.json', text: areaJson.text }] },
  },
};
writeFileSync(out, JSON.stringify(fixture, null, 2) + '\n');
console.log('written', { project: zip.manifest.counts, parts: count });
