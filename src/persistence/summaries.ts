/**
 * Summaries: one row per live record, holding what lists, sort and filter read (name, Area, Panel,
 * completion, thumbnail and the chosen list columns), so a list never loads whole records. Written
 * in the same transaction as the record, and rebuilt for a class when its list columns or
 * effective definition change (DECISIONS › Summaries and list columns).
 *
 * @packageDocumentation
 */
import {
  recordCompletion,
  recordKeys,
  recordValues,
  valueAtPath,
  type ClassDefinition,
} from '../domain/index.ts';
import type { AtlasDatabase, RecordRow, SummaryRow } from './database.ts';

/** What a class's summaries are built from: its effective definition and its list columns. */
export interface SummaryShape {
  readonly definition: ClassDefinition;
  readonly columns: readonly string[];
}

/**
 * The summary of `record`. Completion is the record's own required items against the effective
 * definition. Columns with no value are left out. The thumbnail arrives with media (Phase 3).
 */
export function summaryRow(record: RecordRow, { definition, columns }: SummaryShape): SummaryRow {
  const values = recordValues(record);
  const { done, total } = recordCompletion(definition, values);
  return {
    id: record.id,
    projectId: record.projectId,
    classId: record.classId,
    ...recordKeys(values),
    completion: { done, total },
    columns: Object.fromEntries(
      columns.flatMap((path) => {
        const value = valueAtPath(values, path);
        return value === undefined ? [] : [[path, value] as const];
      }),
    ),
  };
}

/**
 * Writes the summaries of `records` (current versions), deleting those of tombstoned ones. Call
 * inside the transaction that wrote the records, with the summaries store in its scope.
 */
export async function putSummaries(
  db: AtlasDatabase,
  records: readonly RecordRow[],
  shapeOf: (classId: string) => Promise<SummaryShape>,
): Promise<void> {
  const shapes = new Map<string, SummaryShape>();
  const rows: SummaryRow[] = [];
  for (const record of records.filter((r) => !r.deleted)) {
    const shape = shapes.get(record.classId) ?? (await shapeOf(record.classId));
    shapes.set(record.classId, shape);
    rows.push(summaryRow(record, shape));
  }
  await db.summaries.bulkPut(rows);
  await db.summaries.bulkDelete(records.filter((r) => r.deleted).map((r) => r.id));
}
