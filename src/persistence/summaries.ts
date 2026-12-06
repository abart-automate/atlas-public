/**
 * Summaries: one row per live record, holding what lists, sort and filter read (name, Area, Panel,
 * completion, thumbnail and the chosen list columns), so a list never loads whole records
 * (DECISIONS › Summaries and list columns). They are written by the derived stores (see
 * `derived-stores.ts`) in the same transaction as the record.
 *
 * @packageDocumentation
 */
import {
  recordCompletion,
  recordKeys,
  recordValues,
  valueAtPath,
  type ChildCompletion,
  type ClassDefinition,
} from '../domain/index.ts';
import type { RecordRow, SummaryRow } from './database.ts';

/** What a class's summaries are built from: its effective definition and its list columns. */
export interface SummaryShape {
  readonly definition: ClassDefinition;
  readonly columns: readonly string[];
}

/** Where a record sits: its Area and Panel. */
export interface Placement {
  readonly areaId?: string;
  readonly panelId?: string;
}

/** A child record's place in its family (a Card in its Controller). */
export interface SummaryFamily {
  /** The record whose children field holds this one, with where that record sits. */
  readonly parent?: Placement & { readonly id: string };
  /** The completion of each child, its own children included. */
  readonly childCompletion?: ChildCompletion;
}

/**
 * The summary of `record`. Completion is its required items against the effective definition,
 * plus its children's (a Controller includes its Cards, DECISIONS › Card completion). A child sits
 * where its parent does. Columns with no value are left out. The thumbnail arrives with media
 * (Phase 3).
 */
export function summaryRow(
  record: RecordRow,
  { definition, columns }: SummaryShape,
  { parent, childCompletion }: SummaryFamily = {},
): SummaryRow {
  const values = recordValues(record);
  const { name, ...own } = recordKeys(values);
  const { done, total } = recordCompletion(definition, values, {}, childCompletion);
  const { areaId, panelId } = parent ?? own;
  return {
    id: record.id,
    projectId: record.projectId,
    classId: record.classId,
    name,
    ...(areaId === undefined ? {} : { areaId }),
    ...(panelId === undefined ? {} : { panelId }),
    ...(parent === undefined ? {} : { parentId: parent.id }),
    completion: { done, total },
    columns: Object.fromEntries(
      columns.flatMap((path) => {
        const value = valueAtPath(values, path);
        return value === undefined ? [] : [[path, value] as const];
      }),
    ),
  };
}
