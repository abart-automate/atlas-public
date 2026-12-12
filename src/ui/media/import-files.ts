/**
 * Importing many files into a media slot at once, from `<input type="file" multiple>` (Photos,
 * Files, cloud drives). Each file keeps its own name and original bytes, is checked against the
 * slot, prepared and saved on its own, one after another, so one bad file never stops the rest
 * and a crash loses at most the file in flight (DECISIONS › Import, Saving).
 *
 * @packageDocumentation
 */
import type { RecordRepository } from '../../persistence/record-repository.ts';
import { prepareMedia } from './prepare-media.ts';
import { openSlot, saveToSlot, type PrepareFile, type SaveOutcome } from './save-to-slot.ts';

/** One file's outcome. */
export type ImportOutcome = SaveOutcome;

/** Progress after each file: how many are done of how many. */
export interface ImportProgress {
  readonly done: number;
  readonly total: number;
  readonly last: ImportOutcome;
}

/** Options for {@link importFiles}. */
export interface ImportOptions {
  /** Prepares a file for saving; the browser pipeline by default. */
  readonly prepare?: PrepareFile;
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
  const target = await openSlot(repository, recordId, slotPath);
  const list = [...files];
  const outcomes: ImportOutcome[] = [];
  for (const file of list) {
    const outcome = await saveToSlot(target, file, prepare);
    outcomes.push(outcome);
    onProgress?.({ done: outcomes.length, total: list.length, last: outcome });
  }
  return outcomes;
}
