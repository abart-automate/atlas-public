/**
 * Filtered class lists (Phase 5 C3; DECISIONS › List filters): the summaries of a class that pass
 * every filter, in natural order. A linked filter keeps the records linking to a chosen record (an
 * Area, Power supply, Safety Circuit or Network), a child's links counting for its parent (a
 * Controller on a Network through its Cards). A value filter keeps the records whose field holds a
 * chosen value (a custom pick-list or yes/no field). Filtered lists are read whole and sorted in
 * memory (DECISIONS › List sort).
 *
 * @packageDocumentation
 */
import { recordValues, sameValue, valueAtPath } from '../domain/index.ts';
import { linkingRecords } from './card-facts.ts';
import type { AtlasDatabase, SummaryRow } from './database.ts';

/** One filter of a class list. */
export type ListFilter =
  /** Records that link, or whose children link, to record `recordId`. */
  | { readonly kind: 'linked'; readonly recordId: string }
  /** Records whose value at `path` is `value`. */
  | { readonly kind: 'value'; readonly path: string; readonly value: unknown };

/** Natural order of name, ties by ID: the order of class list pages. */
function bySortKey(a: SummaryRow, b: SummaryRow): number {
  return a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id < b.id ? -1 : 1;
}

/** The live summaries of `classId` in `projectId` that pass every one of `filters`, in order. */
export async function readFilteredSummaries(
  db: AtlasDatabase,
  projectId: string,
  classId: string,
  filters: readonly ListFilter[],
): Promise<SummaryRow[]> {
  let rows = await db.summaries.where('[projectId+classId]').equals([projectId, classId]).toArray();
  const linked = filters.flatMap((f) => (f.kind === 'linked' ? [f.recordId] : []));
  if (linked.length > 0) {
    const linking = await linkingRecords(db, linked);
    rows = rows.filter((row) => linked.every((id) => linking.get(id)?.has(row.id) === true));
  }
  const values = filters.flatMap((f) => (f.kind === 'value' ? [f] : []));
  if (values.length > 0 && rows.length > 0) {
    const records = await db.records.bulkGet(rows.map((row) => row.id));
    rows = rows.filter((_row, index) => {
      const record = records[index];
      if (record === undefined) return false;
      const data = recordValues(record);
      return values.every((f) => sameValue(valueAtPath(data, f.path), f.value));
    });
  }
  return rows.sort(bySortKey);
}
