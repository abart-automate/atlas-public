/**
 * Saving one file into a record's media slot: the step shared by import and capture. The slot is
 * looked up once ({@link openSlot}); each file is then checked against it, prepared and saved in
 * its own transaction ({@link saveToSlot}), and any failure comes back as an outcome, never a
 * throw, so the caller can carry on with the next file or shot (DECISIONS › Saving).
 *
 * @packageDocumentation
 */
import {
  mediaSlotsOf,
  slotAccepts,
  type MediaSlotField,
  type RecordIssue,
} from '../../domain/index.ts';
import type { MediaInput } from '../../persistence/media-repository.ts';
import type { MediaRow } from '../../persistence/database.ts';
import type { RecordRepository } from '../../persistence/record-repository.ts';

/** One file's outcome. */
export type SaveOutcome =
  | {
      readonly fileName: string;
      readonly ok: true;
      readonly item: MediaRow;
      readonly warnings: readonly RecordIssue[];
    }
  | { readonly fileName: string; readonly ok: false; readonly error: string };

/** Prepares a file for saving (thumbnail, probe, EXIF): the browser pipeline in the app. */
export type PrepareFile = (file: File) => Promise<MediaInput>;

/** A media slot of one stored record, ready to take files. */
export interface SlotTarget {
  readonly repository: RecordRepository;
  readonly recordId: string;
  readonly slotPath: string;
  /** The slot's definition, with the user's overrides applied. */
  readonly slot: MediaSlotField;
}

/**
 * Looks up the media slot at `slotPath` of record `recordId`. Throws when the record does not exist
 * or the path is not one of its class's media slots: those are programming errors, not bad files.
 */
export async function openSlot(
  repository: RecordRepository,
  recordId: string,
  slotPath: string,
): Promise<SlotTarget> {
  const record = await repository.get(recordId);
  if (record === undefined) throw new Error(`No record ${recordId}`);
  const { definition } = await repository.settings.effectiveDefinition(record.classId);
  const slot = mediaSlotsOf(definition.fields).find((s) => s.path === slotPath)?.field;
  if (slot === undefined) throw new Error(`"${slotPath}" is not a media slot of ${record.classId}`);
  return { repository, recordId, slotPath, slot };
}

/**
 * Saves `file` into `target`. A type the slot does not take is refused before `prepare` runs; a
 * failure to prepare or save is reported in the outcome.
 */
export async function saveToSlot(
  target: SlotTarget,
  file: File,
  prepare: PrepareFile,
): Promise<SaveOutcome> {
  const fileName = file.name;
  if (!slotAccepts(target.slot, file.type)) {
    const type = file.type === '' ? 'an unknown type' : file.type;
    return { fileName, ok: false, error: `This slot does not take ${type}` };
  }
  try {
    const result = await target.repository.media.add(
      target.recordId,
      target.slotPath,
      await prepare(file),
    );
    if (!result.ok) {
      return { fileName, ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { fileName, ok: true, item: result.item, warnings: result.warnings };
  } catch (error) {
    return { fileName, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
