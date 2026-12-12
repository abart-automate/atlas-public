/**
 * The record envelope: the shape of every saved record, whatever its class.
 *
 * @packageDocumentation
 */
import { z } from 'zod';

/**
 * The stamps key and history path of a record's tombstone: the envelope's own `deleted`. Merge
 * reads its stamp like a field's, and undo restores it like one. No class field may use it.
 */
export const TOMBSTONE_PATH = 'deleted';

/** An ISO 8601 date-time, with `Z` or an offset: every time the app stores. */
export const isoTimeSchema = z.iso.datetime({ offset: true });

const isoTime = isoTimeSchema;

/**
 * Checks a record envelope. Strict: unknown keys are rejected rather than dropped, so data from a
 * newer version is never silently lost (it is migrated instead).
 */
export const recordEnvelopeSchema = z.strictObject({
  /** Record ID, given by the caller (UUIDv7). */
  id: z.string().min(1),
  projectId: z.string().min(1),
  classId: z.string().min(1),
  /** Version of the class definition the data was written with. */
  schemaVersion: z.int().positive(),
  /** Core field values, keyed by field ID. */
  data: z.record(z.string(), z.unknown()),
  /** User-added attribute values, keyed by attribute ID. */
  userData: z.record(z.string(), z.unknown()),
  createdAt: isoTime,
  /** User name. */
  createdBy: z.string(),
  updatedAt: isoTime,
  updatedBy: z.string(),
  /** Random ID of the install that last wrote the record. */
  deviceId: z.string().min(1),
  /** Field path → time of its last change, used by merge. */
  stamps: z.record(z.string(), isoTime),
  /** Tombstone: deleted records are kept until merge-safe compaction. */
  deleted: z.boolean(),
});

/** Every saved record, whatever its class. */
export type RecordEnvelope = z.infer<typeof recordEnvelopeSchema>;
