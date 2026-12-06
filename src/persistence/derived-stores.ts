/**
 * The derived stores, kept in step with records: links, summaries and roll-ups. Every record write
 * updates them in its own transaction; {@link rebuildProject} rebuilds a whole project from its
 * records (after an import, or to repair).
 *
 * Roll-ups: for the Project and each Area and Panel, the number of live records per class and
 * their completion summed by items. A child (a Card) sits where its parent (its Controller) does
 * and its items count once, through its parent. A scope with no records has no roll-up row: read
 * it as empty.
 *
 * @packageDocumentation
 */
import Dexie from 'dexie';
import {
  recordKeys,
  recordValues,
  sameValue,
  sumCompletion,
  type Completion,
} from '../domain/index.ts';
import type { AtlasDatabase, LinkRow, RecordRow, RollupRow, SummaryRow } from './database.ts';
import { putLinks } from './links.ts';
import { readableRecord, type RecordSchema } from './stored-records.ts';
import { summaryRow, type Placement, type SummaryShape } from './summaries.ts';

/** What the derived stores are built with. */
export interface DerivedContext {
  readonly db: AtlasDatabase;
  readonly schema: RecordSchema;
  /** The effective definition and list columns of a class. */
  readonly shapeOf: (classId: string) => Promise<SummaryShape>;
}

/** Every store the derived stores write, with the settings their summaries read. */
export function derivedTables(db: AtlasDatabase) {
  return [db.records, db.links, db.summaries, db.rollups, db.settings, db.userAttributes];
}

/**
 * Updates the derived stores after `records` (current versions) were written: their links, the
 * summaries of their families (parents, children, old and new) and the roll-ups of every scope
 * they were or are in. Call inside the transaction that wrote them, over {@link derivedTables}.
 */
export async function writeDerived(
  context: DerivedContext,
  records: readonly RecordRow[],
): Promise<void> {
  const { db, schema } = context;
  const ids = records.map((record) => record.id);
  const before = await childLinks(db, 'fromRecordId', ids);
  await putLinks(db, schema, records);
  await refreshSummaries(context, [...ids, ...before.map((link) => link.toRecordId)]);
}

/**
 * Recomputes the summaries of `ids` and of their families, then the roll-ups of every scope the
 * old or new summaries are in. A record that cannot be read keeps its summary; a missing or
 * tombstoned one loses it. Call inside a transaction over {@link derivedTables}.
 */
export async function refreshSummaries(
  context: DerivedContext,
  ids: readonly string[],
): Promise<void> {
  const { db, schema, shapeOf } = context;
  const { members, links } = await family(db, ids);
  // Sorted, so a family is always built in the same order (it matters only for a cycle).
  const memberIds = [...members].sort();
  const [rows, old] = await Promise.all([
    db.records.bulkGet(memberIds),
    db.summaries.bulkGet(memberIds),
  ]);
  const records = new Map(
    rows
      .flatMap((row) => (row === undefined ? [] : readableRecord(schema, row)))
      .map((r) => [r.id, r]),
  );
  const stored = new Set(rows.flatMap((row) => (row === undefined ? [] : [row.id])));
  const parentOf = parentsOf(links);
  const shapes = new Map<string, SummaryShape>();
  for (const record of records.values()) {
    if (!shapes.has(record.classId)) shapes.set(record.classId, await shapeOf(record.classId));
  }

  const built = new Map<string, SummaryRow | undefined>();
  const summaryOf = (id: string, seen: ReadonlySet<string>): SummaryRow | undefined => {
    if (built.has(id)) return built.get(id);
    const record = live(id, seen);
    const shape = record === undefined ? undefined : shapes.get(record.classId);
    if (record === undefined || shape === undefined) return undefined;
    const path = new Set([...seen, id]);
    const parentId = parentOf.get(id);
    const summary = summaryRow(record, shape, {
      ...(parentId === undefined
        ? {}
        : { parent: { id: parentId, ...placementOf(parentId, new Set([id])) } }),
      childCompletion: (childId) => summaryOf(childId, path)?.completion,
    });
    built.set(id, summary);
    return summary;
  };
  // Where a record sits: where its parent sits, else its own Area and Panel. Needs no completion,
  // so a child can be placed before its parent's summary (which needs the child's) is built.
  const placementOf = (id: string, seen: ReadonlySet<string>): Placement => {
    const record = live(id, seen);
    if (record === undefined) return {};
    const parentId = parentOf.get(id);
    if (parentId !== undefined) return placementOf(parentId, new Set([...seen, id]));
    const { areaId, panelId } = recordKeys(recordValues(record));
    return {
      ...(areaId === undefined ? {} : { areaId }),
      ...(panelId === undefined ? {} : { panelId }),
    };
  };
  // A live, readable record not already on the path (children links could form a cycle).
  const live = (id: string, seen: ReadonlySet<string>): RecordRow | undefined => {
    const record = records.get(id);
    return record === undefined || record.deleted || seen.has(id) ? undefined : record;
  };

  const written: SummaryRow[] = [];
  const dropped: string[] = [];
  memberIds.forEach((id) => {
    const summary = summaryOf(id, new Set());
    if (summary !== undefined) written.push(summary);
    else if (!stored.has(id) || records.get(id)?.deleted === true) dropped.push(id);
  });
  await db.summaries.bulkPut(written);
  await db.summaries.bulkDelete(dropped);
  await refreshRollups(
    db,
    [...old.flatMap((s) => (s === undefined ? [] : [s])), ...written],
    [...records.values()],
  );
}

/**
 * Rebuilds every derived row of `projectId` from its records: links, summaries and roll-ups.
 * For after an import, or to repair a store.
 */
export async function rebuildProject(context: DerivedContext, projectId: string): Promise<void> {
  const { db, schema } = context;
  await db.transaction('rw', derivedTables(db), async () => {
    const rows = await db.records.where('projectId').equals(projectId).toArray();
    const ids = new Set(rows.map((row) => row.id));
    // Rows of records that no longer exist go; a record that cannot be read keeps its own.
    await db.links
      .where('projectId')
      .equals(projectId)
      .filter((link) => !ids.has(link.fromRecordId))
      .delete();
    await projectSummaries(db, projectId)
      .filter((summary) => !ids.has(summary.id))
      .delete();
    await db.rollups.where('projectId').equals(projectId).delete();
    await putLinks(
      db,
      schema,
      rows.flatMap((row) => readableRecord(schema, row)),
    );
    await refreshSummaries(context, [...ids]);
  });
}

/** The derived stores the consistency check compares. */
export type DerivedStore = 'links' | 'summaries' | 'rollups';

/** A derived row that differs from what its records give. */
export interface Difference {
  readonly store: DerivedStore;
  /** The row's key: link ID, record ID or scope ID. */
  readonly id: string;
  /** `missing`: the records give it but it is not stored; `unexpected`: the reverse. */
  readonly problem: 'missing' | 'unexpected' | 'different';
}

/** Thrown to roll back the check's rebuild; never escapes {@link checkProject}. */
class RollBack extends Error {}

/**
 * The consistency check: rebuilds `projectId`'s derived stores from its records and reports every
 * row that differs from what was stored. The rebuild is rolled back unless `repair` is set, so a
 * check changes nothing.
 */
export async function checkProject(
  context: DerivedContext,
  projectId: string,
  { repair = false }: { readonly repair?: boolean } = {},
): Promise<Difference[]> {
  const { db } = context;
  let differences: Difference[] = [];
  try {
    await db.transaction('rw', derivedTables(db), async () => {
      const stored = await derivedRowsOf(db, projectId);
      await rebuildProject(context, projectId);
      differences = compareRows(stored, await derivedRowsOf(db, projectId));
      if (!repair) throw new RollBack();
    });
  } catch (error) {
    if (!(error instanceof RollBack)) throw error;
  }
  return differences;
}

type DerivedRows = Record<DerivedStore, ReadonlyMap<string, unknown>>;

/** Every derived row of `projectId`, by store and key. */
async function derivedRowsOf(db: AtlasDatabase, projectId: string): Promise<DerivedRows> {
  const [links, summaries, rollups] = await Promise.all([
    db.links.where('projectId').equals(projectId).toArray(),
    projectSummaries(db, projectId).toArray(),
    db.rollups.where('projectId').equals(projectId).toArray(),
  ]);
  return {
    links: new Map(links.map((row) => [row.id, row])),
    summaries: new Map(summaries.map((row) => [row.id, row])),
    rollups: new Map(rollups.map((row) => [row.scopeId, row])),
  };
}

/** The rows of `stored` that differ from `expected`, store by store, sorted by key. */
function compareRows(stored: DerivedRows, expected: DerivedRows): Difference[] {
  const stores: readonly DerivedStore[] = ['links', 'summaries', 'rollups'];
  return stores.flatMap((store) => {
    const ids = [...new Set([...stored[store].keys(), ...expected[store].keys()])].sort();
    return ids.flatMap((id): Difference[] => {
      const has = stored[store].has(id);
      const wants = expected[store].has(id);
      if (has && !wants) return [{ store, id, problem: 'unexpected' }];
      if (!has && wants) return [{ store, id, problem: 'missing' }];
      return sameValue(stored[store].get(id), expected[store].get(id))
        ? []
        : [{ store, id, problem: 'different' }];
    });
  });
}

/** The roll-up of `scopeId`, or an empty one when no record is in it. */
export async function rollupOf(
  db: AtlasDatabase,
  scopeId: string,
  projectId: string,
): Promise<RollupRow> {
  return (
    (await db.rollups.get(scopeId)) ?? {
      scopeId,
      projectId,
      counts: {},
      completion: { done: 0, total: 0 },
    }
  );
}

/** The roll-up of a scope holding `rows`; the scope's own record is not counted. */
export function rollupRow(
  scopeId: string,
  projectId: string,
  rows: readonly SummaryRow[],
): RollupRow {
  const members = rows.filter((row) => row.id !== scopeId);
  const counts: Record<string, number> = {};
  for (const row of members) counts[row.classId] = (counts[row.classId] ?? 0) + 1;
  const completion: Completion = sumCompletion(
    members.filter((row) => row.parentId === undefined).map((row) => row.completion),
  );
  return {
    scopeId,
    projectId,
    counts,
    completion: { done: completion.done, total: completion.total },
  };
}

/** Recomputes the roll-ups of every scope `summaries` are in, and of the projects of `records`. */
async function refreshRollups(
  db: AtlasDatabase,
  summaries: readonly SummaryRow[],
  records: readonly RecordRow[],
): Promise<void> {
  const scopes = new Map<string, { projectId: string; index?: 'areaId' | 'panelId' }>();
  for (const { projectId } of [...summaries, ...records]) scopes.set(projectId, { projectId });
  for (const s of summaries) {
    if (s.areaId !== undefined) scopes.set(s.areaId, { projectId: s.projectId, index: 'areaId' });
    if (s.panelId !== undefined)
      scopes.set(s.panelId, { projectId: s.projectId, index: 'panelId' });
  }
  for (const [scopeId, { projectId, index }] of scopes) {
    const rows =
      index === undefined
        ? await projectSummaries(db, projectId).toArray()
        : await db.summaries
            .where(index === 'areaId' ? '[projectId+areaId]' : '[projectId+panelId]')
            .equals([projectId, scopeId])
            .toArray();
    const rollup = rollupRow(scopeId, projectId, rows);
    if (Object.keys(rollup.counts).length === 0) await db.rollups.delete(scopeId);
    else await db.rollups.put(rollup);
  }
}

/** Every summary of `projectId`. */
function projectSummaries(db: AtlasDatabase, projectId: string) {
  return db.summaries
    .where('[projectId+classId]')
    .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey]);
}

/**
 * `ids` with every record whose summary depends on theirs: their ancestors (whose completion
 * includes theirs) and descendants (which sit where they do), through children links. Also gives
 * the children links among them.
 */
async function family(
  db: AtlasDatabase,
  ids: readonly string[],
): Promise<{ members: Set<string>; links: LinkRow[] }> {
  const members = new Set(ids);
  const links = new Map<string, LinkRow>();
  let frontier = [...members];
  while (frontier.length > 0) {
    const found = [
      ...(await childLinks(db, 'fromRecordId', frontier)),
      ...(await childLinks(db, 'toRecordId', frontier)),
    ];
    frontier = [];
    for (const link of found) {
      links.set(link.id, link);
      for (const id of [link.fromRecordId, link.toRecordId]) {
        if (!members.has(id)) {
          members.add(id);
          frontier.push(id);
        }
      }
    }
  }
  return { members, links: [...links.values()] };
}

/** The children links whose `side` is one of `ids`. */
async function childLinks(
  db: AtlasDatabase,
  side: 'fromRecordId' | 'toRecordId',
  ids: readonly string[],
): Promise<LinkRow[]> {
  const rows = await db.links.where(side).anyOf(ids).toArray();
  return rows.filter((link) => link.kind === 'children');
}

/**
 * Each child's parent, from children links. A child held by two parents (invalid, warned about)
 * gets the one with the lowest ID, so the result never depends on the order links are read in.
 */
function parentsOf(links: readonly LinkRow[]): Map<string, string> {
  const parents = new Map<string, string>();
  for (const { toRecordId, fromRecordId } of links) {
    const current = parents.get(toRecordId);
    if (current === undefined || fromRecordId < current) parents.set(toRecordId, fromRecordId);
  }
  return parents;
}
