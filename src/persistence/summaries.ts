/**
 * Summaries: one row per live record, holding what lists, sort and filter read (name, Area, Panel,
 * completion, thumbnail and the chosen list columns), so a list never loads whole records
 * (DECISIONS › Summaries and list columns). They are written by the derived stores (see
 * `derived-stores.ts`) in the same transaction as the record.
 *
 * @packageDocumentation
 */
import {
  naturalSortKey,
  recordCompletion,
  recordKeys,
  recordValues,
  summaryThumbnail,
  valueAtPath,
  type ChildCompletion,
  type ClassDefinition,
  type ThumbnailCandidate,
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
  /** The stored media item with an ID, for the record's thumbnail. */
  readonly mediaOf?: (id: string) => ThumbnailCandidate | undefined;
}

/**
 * The summary of `record`. Completion is its required items against the effective definition,
 * plus its children's (a Controller includes its Cards, DECISIONS › Card completion). A child sits
 * where its parent does. Columns with no value are left out. The thumbnail is the first image's
 * (see `summaryThumbnail`).
 */
export function summaryRow(
  record: RecordRow,
  { definition, columns }: SummaryShape,
  { parent, childCompletion, mediaOf = () => undefined }: SummaryFamily = {},
): SummaryRow {
  const values = recordValues(record);
  const { name, ...own } = recordKeys(values);
  const { done, total } = recordCompletion(definition, values, {}, childCompletion);
  const { areaId, panelId } = parent ?? own;
  const thumbKey = summaryThumbnail(definition.fields, values, mediaOf);
  return {
    id: record.id,
    projectId: record.projectId,
    classId: record.classId,
    name,
    sortKey: naturalSortKey(name),
    ...(areaId === undefined ? {} : { areaId }),
    ...(panelId === undefined ? {} : { panelId }),
    ...(parent === undefined ? {} : { parentId: parent.id }),
    completion: { done, total },
    ...(thumbKey === undefined ? {} : { thumbKey }),
    columns: Object.fromEntries(
      columns.flatMap((path) => {
        const value = valueAtPath(values, path);
        return value === undefined ? [] : [[path, value] as const];
      }),
    ),
  };
}
