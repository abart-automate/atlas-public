/**
 * The Phase 3 media device check (E2), import part: saves picked files through the real media
 * pipeline (prepare, then `repository.media.add`) into a database of its own, then reads each one
 * back and compares it with the source, byte for byte. The app's data is never touched.
 *
 * @packageDocumentation
 */
import { uuidv7 } from 'uuidv7';
import { CLASSES, MIGRATIONS } from '../../domain/index.ts';
import { AtlasDatabase } from '../../persistence/database.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import { BROWSER_DECODERS } from '../media/decoders.ts';
import { importFiles } from '../media/import-files.ts';
import type { ResultRow } from './results-panel.tsx';

/** The check's own database, deleted by {@link clearMediaCheck}. */
export const MEDIA_CHECK_DATABASE = 'controls-atlas-media-check';

const PROJECT = 'media-check';

/** The Area class's slot that takes any media. */
const SLOT = 'otherMedia';

function openRepository(): { db: AtlasDatabase; repository: RecordRepository } {
  const db = new AtlasDatabase(MEDIA_CHECK_DATABASE);
  const repository = new RecordRepository({
    db,
    session: {
      deviceId: 'media-check',
      userName: 'Media check',
      now: () => new Date().toISOString(),
      newId: uuidv7,
    },
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  return { db, repository };
}

/** The check's Area record, made on first use. */
async function checkArea(repository: RecordRepository): Promise<string> {
  const [existing] = await repository.list(PROJECT, 'area');
  if (existing !== undefined) return existing.id;
  const draft = repository.newDraft(PROJECT, 'area');
  const saved = await repository.save({ ...draft, data: { ...draft.data, name: 'Media check' } });
  if (!saved.ok) throw new Error(saved.errors.map((e) => e.message).join('; '));
  return draft.id;
}

/** SHA-256 of `blob`, as hex. */
async function digest(blob: Blob): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `width×height` of a stored thumbnail, decoded the way the app will show it. */
async function thumbnailSize(blob: Blob | undefined): Promise<string> {
  if (blob === undefined) return 'none';
  const picture = await BROWSER_DECODERS.image(blob);
  if (picture === undefined) return 'undecodable';
  picture.close();
  return `${String(picture.width)}×${String(picture.height)}`;
}

/**
 * Imports `files` into the check's Area and checks each stored original against its source.
 * One row per file.
 */
export async function importAndVerify(files: readonly File[]): Promise<ResultRow[]> {
  const { db, repository } = openRepository();
  try {
    const areaId = await checkArea(repository);
    const rows: ResultRow[] = [];
    const started = new Map<string, number>();
    let last = performance.now();
    const outcomes = await importFiles(repository, areaId, SLOT, files, {
      onProgress: ({ last: outcome }) => {
        const now = performance.now();
        started.set(outcome.fileName, Math.round(now - last));
        last = now;
      },
    });
    for (const [index, outcome] of outcomes.entries()) {
      const source = files[index];
      const base: ResultRow = {
        file: outcome.fileName,
        type: source?.type ?? '',
        sourceBytes: source?.size ?? 0,
        saveMs: started.get(outcome.fileName) ?? 0,
      };
      if (!outcome.ok) {
        rows.push({ ...base, ok: false, error: outcome.error });
        continue;
      }
      const { item } = outcome;
      const stored = await repository.media.blob(item.blobKey);
      const sameBytes =
        stored !== undefined &&
        source !== undefined &&
        (await digest(stored)) === (await digest(source));
      rows.push({
        ...base,
        ok: sameBytes,
        storedBytes: stored?.size ?? 0,
        sameBytes,
        size: item.width === undefined ? 'unknown' : `${String(item.width)}×${String(item.height)}`,
        durationSec: item.durationSec ?? null,
        thumbnail: await thumbnailSize(
          item.thumbKey === undefined ? undefined : await repository.media.blob(item.thumbKey),
        ),
        capturedAt: item.capturedAt,
        orientation: item.orientation ?? null,
        warnings: outcome.warnings.map((w) => w.message).join('; '),
      });
    }
    return rows;
  } finally {
    db.close();
  }
}

/** Deletes the check's database. */
export async function clearMediaCheck(): Promise<void> {
  await AtlasDatabase.delete(MEDIA_CHECK_DATABASE);
}
