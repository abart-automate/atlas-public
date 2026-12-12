/**
 * Importing many files into a media slot at once, from `<input type="file" multiple>` (Photos,
 * Files, cloud drives). Each file keeps its own name and original bytes, is checked against the
 * slot, prepared and saved on its own, one after another, so one bad file never stops the rest
 * and a crash loses at most the file in flight (DECISIONS › Import, Saving).
 *
 * @packageDocumentation
 */
import { mediaSlotsOf, slotAccepts, type RecordIssue } from '../../domain/index.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import type { MediaRow } from '../../persistence/database.ts';
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { prepareMedia } from './prepare-media.ts';

/** One file's outcome. */
export type ImportOutcome =
  | {
      readonly fileName: string;
      readonly ok: true;
      readonly item: MediaRow;
      readonly warnings: readonly RecordIssue[];
    }
  | { readonly fileName: string; readonly ok: false; readonly error: string };

/** Progress after each file: how many are done of how many. */
export interface ImportProgress {
  readonly done: number;
  readonly total: number;
  readonly last: ImportOutcome;
}

/** Options for {@link importFiles}. */
export interface ImportOptions {
  /** Prepares a file for saving; the browser pipeline by default. */
  readonly prepare?: (file: File) => Promise<MediaInput>;
  readonly onProgress?: (progress: ImportProgress) => void;
}

/**
 * Saves `files` into the media slot at `slotPath` of record `recordId`, in order. A file the slot
 * does not accept is refused before any work is done on it; a file that fails to prepare or save
 * is reported and the next one goes on.
 */
export async function importFiles(
  repository: RecordRepository,
  recordId: string,
  slotPath: string,
  files: Iterable<File>,
  { prepare = prepareMedia, onProgress }: ImportOptions = {},
): Promise<ImportOutcome[]> {
  const record = await repository.get(recordId);
  if (record === undefined) throw new Error(`No record ${recordId}`);
  const { definition } = await repository.settings.effectiveDefinition(record.classId);
  const found = mediaSlotsOf(definition.fields).find((s) => s.path === slotPath)?.field;
  if (found === undefined)
    throw new Error(`"${slotPath}" is not a media slot of ${record.classId}`);
  const slot = found;

  const list = [...files];
  const outcomes: ImportOutcome[] = [];
  for (const file of list) {
    const outcome = await importOne(file);
    outcomes.push(outcome);
    onProgress?.({ done: outcomes.length, total: list.length, last: outcome });
  }
  return outcomes;

  async function importOne(file: File): Promise<ImportOutcome> {
    const fileName = file.name;
    if (!slotAccepts(slot, file.type)) {
      const type = file.type === '' ? 'an unknown type' : file.type;
      return { fileName, ok: false, error: `This slot does not take ${type}` };
    }
    try {
      const result = await repository.media.add(recordId, slotPath, await prepare(file));
      if (!result.ok) {
        return { fileName, ok: false, error: result.errors.map((e) => e.message).join('; ') };
      }
      return { fileName, ok: true, item: result.item, warnings: result.warnings };
    } catch (error) {
      return { fileName, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
