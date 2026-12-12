/**
 * Migration on import (Phase 4 C2, DATA_MODEL › Composition rule 3): records written with an
 * older class version are brought to this app's version through the shipped data migrations, as
 * stored records are when read. A record of a class this app does not know, or newer than it
 * knows, is refused with "update the app first": never guessed at.
 *
 * @packageDocumentation
 */
import { migrateData, type RecordEnvelope } from '../domain/index.ts';
import type { RecordSchema } from '../persistence/stored-records.ts';
import type { ExportData } from './format/export-format.ts';
import type { ImportProblem } from './read-import.ts';

/** Message added to every refusal that an app update would fix. */
const UPDATE_FIRST = 'update the app first';

/** `data` with every record at its class's current version, or why it cannot be. */
export function migrateImport(
  data: ExportData,
  schema: RecordSchema,
): { ok: true; data: ExportData } | { ok: false; problems: readonly ImportProblem[] } {
  const problems: ImportProblem[] = [];
  const records: RecordEnvelope[] = [];
  for (const record of data.records) {
    const definition = schema.classes.get(record.classId);
    if (definition === undefined) {
      problems.push({
        message: `Record ${record.id} is of a class this app does not know (${record.classId}); ${UPDATE_FIRST}`,
      });
      continue;
    }
    if (record.schemaVersion === definition.version) {
      records.push(record);
      continue;
    }
    const result = migrateData(definition, schema.migrations, record.data, record.schemaVersion);
    if (!result.ok) {
      const newer = record.schemaVersion > definition.version;
      problems.push({
        message: `Record ${record.id}: ${result.reason}${newer ? `; ${UPDATE_FIRST}` : ''}`,
      });
      continue;
    }
    records.push({ ...record, data: { ...result.data }, schemaVersion: definition.version });
  }
  for (const classId of Object.keys(data.userAttributes)) {
    if (schema.classes.get(classId) === undefined) {
      problems.push({
        message: `Custom fields for a class this app does not know (${classId}); ${UPDATE_FIRST}`,
      });
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, data: { ...data, records } };
}
