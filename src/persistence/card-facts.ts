/**
 * What list cards show beyond a record's summary (DECISIONS › List cards): the names of the Area
 * and Panel it sits in, its counts of related records, the names of the records it links to (a
 * Device's Networks) and the completion of the records inside it. Read for a page of summaries at
 * once, from the summaries, roll-ups and links stores, never whole records.
 *
 * @packageDocumentation
 */
import { listCard, type Completion } from '../domain/index.ts';
import type { AtlasDatabase, SummaryRow } from './database.ts';

/** The facts of one record's card. */
export interface CardFacts {
  readonly areaName?: string;
  readonly panelName?: string;
  /** Related records per class, for each class its card counts (see `listCard`). */
  readonly counts: Readonly<Record<string, number>>;
  /** Names of the records it or its children link to, of the classes its card names, A–Z. */
  readonly linked: readonly string[];
  /** Completion of the records placed in it, when its card shows a contents bar. */
  readonly contents?: Completion;
}

const EMPTY_COMPLETION: Completion = { done: 0, total: 0 };

/** The live summaries of `ids` by ID (a deleted or missing record has none). */
async function summariesById(
  db: AtlasDatabase,
  ids: Iterable<string>,
): Promise<Map<string, SummaryRow>> {
  const unique = [...new Set(ids)];
  const rows = unique.length === 0 ? [] : await db.summaries.bulkGet(unique);
  return new Map(rows.flatMap((row) => (row === undefined ? [] : [[row.id, row] as const])));
}

/**
 * The live records linking to each of `targetIds`, a child (a Card) counted as its parent (its
 * Controller), each once: target ID → linking record's summary by ID. A record linking to itself
 * is left out.
 */
export async function linkingRecords(
  db: AtlasDatabase,
  targetIds: readonly string[],
): Promise<Map<string, Map<string, SummaryRow>>> {
  if (targetIds.length === 0) return new Map();
  const links = await db.links
    .where('toRecordId')
    .anyOf([...targetIds])
    .toArray();
  const from = await summariesById(
    db,
    links.map((link) => link.fromRecordId),
  );
  const parents = await summariesById(
    db,
    [...from.values()].flatMap((row) => (row.parentId === undefined ? [] : [row.parentId])),
  );
  const result = new Map<string, Map<string, SummaryRow>>();
  for (const link of links) {
    const source = from.get(link.fromRecordId);
    const record = source?.parentId === undefined ? source : parents.get(source.parentId);
    if (record === undefined || record.id === link.toRecordId) continue;
    result.set(
      link.toRecordId,
      (result.get(link.toRecordId) ?? new Map<string, SummaryRow>()).set(record.id, record),
    );
  }
  return result;
}

/** For each record of `rows` whose card counts what links to it: those records by class. */
async function linkCounts(
  db: AtlasDatabase,
  rows: readonly SummaryRow[],
): Promise<Map<string, Map<string, number>>> {
  const targets = rows.filter((row) => {
    const card = listCard(row.classId);
    return card.countsFrom === 'links' && card.counts.length > 0;
  });
  const linking = await linkingRecords(
    db,
    targets.map((row) => row.id),
  );
  const result = new Map<string, Map<string, number>>();
  for (const [toId, records] of linking) {
    const byClass = new Map<string, number>();
    for (const record of records.values()) {
      byClass.set(record.classId, (byClass.get(record.classId) ?? 0) + 1);
    }
    result.set(toId, byClass);
  }
  return result;
}

/**
 * For each record of `rows` whose card names linked records: the names of the records of those
 * classes it, or one of its children (a Controller's Cards), links to.
 */
async function linkedNames(
  db: AtlasDatabase,
  rows: readonly SummaryRow[],
): Promise<Map<string, string[]>> {
  const sources = rows.filter((row) => listCard(row.classId).linked.length > 0);
  if (sources.length === 0) return new Map();
  const own = await db.links
    .where('fromRecordId')
    .anyOf(sources.map((row) => row.id))
    .toArray();
  const childOf = new Map(
    own
      .filter((link) => link.kind === 'children')
      .map((link) => [link.toRecordId, link.fromRecordId]),
  );
  const fromChildren =
    childOf.size === 0
      ? []
      : await db.links
          .where('fromRecordId')
          .anyOf([...childOf.keys()])
          .toArray();
  const all = [...own, ...fromChildren];
  const to = await summariesById(
    db,
    all.map((link) => link.toRecordId),
  );
  const names = new Map<string, Set<string>>();
  for (const link of all) {
    const ownerId = childOf.get(link.fromRecordId) ?? link.fromRecordId;
    const owner = sources.find((row) => row.id === ownerId);
    const target = to.get(link.toRecordId);
    if (owner === undefined || target === undefined || link.kind === 'children') continue;
    if (!listCard(owner.classId).linked.includes(target.classId)) continue;
    names.set(ownerId, (names.get(ownerId) ?? new Set()).add(target.name));
  }
  return new Map(
    [...names].map(([id, set]) => [id, [...set].sort((a, b) => a.localeCompare(b))] as const),
  );
}

/** The card facts of each of `rows`, by record ID. */
export async function readCardFacts(
  db: AtlasDatabase,
  rows: readonly SummaryRow[],
): Promise<Map<string, CardFacts>> {
  const scopes = rows.filter((row) => listCard(row.classId).countsFrom === 'contents');
  const [places, rollups, counts, linked] = await Promise.all([
    summariesById(
      db,
      rows.flatMap((row) => [row.areaId, row.panelId].filter((id) => id !== undefined)),
    ),
    scopes.length === 0 ? [] : db.rollups.bulkGet(scopes.map((row) => row.id)),
    linkCounts(db, rows),
    linkedNames(db, rows),
  ]);
  const rollupOf = new Map(
    rollups.flatMap((rollup) => (rollup === undefined ? [] : [[rollup.scopeId, rollup] as const])),
  );
  return new Map(
    rows.map((row) => {
      const card = listCard(row.classId);
      const rollup = rollupOf.get(row.id);
      const counted = counts.get(row.id);
      const area = row.areaId === undefined ? undefined : places.get(row.areaId);
      const panel = row.panelId === undefined ? undefined : places.get(row.panelId);
      const facts: CardFacts = {
        ...(area === undefined ? {} : { areaName: area.name }),
        ...(panel === undefined ? {} : { panelName: panel.name }),
        counts: Object.fromEntries(
          card.counts.map((classId) => [
            classId,
            card.countsFrom === 'contents'
              ? (rollup?.counts[classId] ?? 0)
              : (counted?.get(classId) ?? 0),
          ]),
        ),
        linked: linked.get(row.id) ?? [],
        ...(card.contentsBar ? { contents: rollup?.completion ?? EMPTY_COMPLETION } : {}),
      };
      return [row.id, facts] as const;
    }),
  );
}
