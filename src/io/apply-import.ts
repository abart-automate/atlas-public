/**
 * Applying a confirmed import (Phase 4 C5): the rows its dry run worked out are written in one
 * transaction with the project's derived stores rebuilt (see `RecordRepository.applyImport`).
 * Refused unless the dry run is ready: no errors, conflicts, clashing rows or undecided ties.
 *
 * @packageDocumentation
 */
import type { ByteProgress, RecordRepository } from '../persistence/record-repository.ts';
import type { DryRun } from './dry-run.ts';

/**
 * Writes the import `run` describes; `onProgress` follows the media bytes stored. Throws if it is
 * not ready; run the dry run again first.
 */
export async function applyImport(
  repository: Pick<RecordRepository, 'applyImport'>,
  run: DryRun,
  onProgress?: ByteProgress,
): Promise<void> {
  if (!run.ready) throw new Error('This import is not ready: resolve what its dry run lists first');
  await repository.applyImport(run.projectId, run.writes, onProgress ? { onProgress } : {});
}
