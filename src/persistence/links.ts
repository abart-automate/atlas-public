/**
 * The link index: one row per link a record makes (reference, children, switch port), written in
 * the same transaction as the record. The other side of every link is found here, so it is never
 * stored twice (DECISIONS › Links store). Feeds the derived `switchLinks` field, the switch port
 * picker, and the references a delete checks (DECISIONS › Delete rules).
 *
 * @packageDocumentation
 */
import {
  findField,
  linkKey,
  networkVlanId,
  recordKeys,
  recordLinks,
  recordPorts,
  valueAtPath,
  type ClassDefinition,
  type RecordLink,
} from '../domain/index.ts';
import type { AtlasDatabase, LinkRow, RecordRow, SummaryRow } from './database.ts';
import { readableRecord, type RecordSchema } from './stored-records.ts';

/** The stored link rows of `record`, a record of class `definition`. */
export function linkRows(record: RecordRow, definition: ClassDefinition): LinkRow[] {
  return recordLinks(definition, record.data).map((link) => ({
    ...link,
    id: `${record.id}|${linkKey(link)}`,
    projectId: record.projectId,
    fromRecordId: record.id,
  }));
}

/**
 * Replaces the links of `records` (current versions) with the ones their values make now; a
 * tombstoned record makes none. Call inside the transaction that wrote the records, with the
 * links store in its scope.
 */
export async function putLinks(
  db: AtlasDatabase,
  schema: RecordSchema,
  records: readonly RecordRow[],
): Promise<void> {
  const ids = records.map((record) => record.id);
  await db.links.where('fromRecordId').anyOf(ids).delete();
  await db.links.bulkPut(
    records.flatMap((record) => {
      const definition = schema.classes.get(record.classId);
      return record.deleted || definition === undefined ? [] : linkRows(record, definition);
    }),
  );
}

/** The key of a port link in {@link LinkQueries.linkedPorts}' result. */
export function linkedPortKey(link: {
  readonly recordId: string;
  readonly portId: string;
}): string {
  return `${link.recordId}|${link.portId}`;
}

/** A port the switch port picker offers. */
export interface PortCandidate {
  readonly recordId: string;
  readonly classId: string;
  /** Name of the record holding the port. */
  readonly recordName: string;
  /** Path of the port field, such as `ports`, `managementPort` or `switchPorts`. */
  readonly fieldPath: string;
  readonly portId: string;
  readonly portNumber: string;
  /** Another switch's switch port: offered whatever its VLAN, since a trunk carries many. */
  readonly uplink: boolean;
  /** The Network a port is on; a switch port has none. */
  readonly networkId?: string;
  /** The VLAN a switch port is on, when set. */
  readonly vlanId?: number;
}

/**
 * The switch port a picker is choosing for: its switch and its VLAN. With no VLAN set, only
 * uplinks are offered, since no Network is on it.
 */
export interface PickingSwitchPort {
  readonly switchId: string;
  readonly vlanId?: number;
}

/** What a stored switch port link shows: the linked record and port, as the user knows them. */
export interface LinkedPort {
  readonly recordId: string;
  readonly classId: string;
  readonly recordName: string;
  readonly portNumber: string;
}

/** A link to a record from another live record, with what a delete preview shows of it. */
export interface Reference extends RecordLink {
  /** The linking record. */
  readonly recordId: string;
  readonly classId: string;
  /** Name of the linking record; empty when it has no summary (it cannot be read). */
  readonly recordName: string;
  /**
   * Whether it blocks deleting the record. Every link does but a parent's children link: a
   * deleted child is taken out of its parent's list instead (DECISIONS › Delete rules).
   */
  readonly blocksDelete: boolean;
}

/** What links to a record, and the records it holds as children. */
export interface RecordReferences {
  /** Links from other live records, by record name then field path. */
  readonly referencedBy: readonly Reference[];
  /**
   * Live records in its children fields, and theirs, at any depth: what "delete with children"
   * tombstones with it (DECISIONS › Delete rules). Parents before their children.
   */
  readonly children: readonly SummaryRow[];
}

/** What deleting a record would do; it goes ahead only when nothing blocks it. */
export interface DeletePreview {
  /** The records it tombstones: the record, then its children at any depth. */
  readonly deleted: readonly SummaryRow[];
  /** Links to any of them from records that stay: each must be reassigned or cleared first. */
  readonly blockers: readonly Reference[];
  /** Parents that stay and list one of them as a child: they are taken out of the list. */
  readonly unlisted: readonly Reference[];
}

/** Questions answered from the link index. */
export class LinkQueries {
  readonly #db: AtlasDatabase;
  readonly #schema: RecordSchema;

  constructor(db: AtlasDatabase, schema: RecordSchema) {
    this.#db = db;
    this.#schema = schema;
  }

  /** Every link to `recordId`, from live records. */
  async linksTo(recordId: string): Promise<LinkRow[]> {
    return this.#db.links.where('toRecordId').equals(recordId).toArray();
  }

  /**
   * Every link to `recordId` from other live records (references, a parent's children link,
   * switch ports and port Networks), and the live records it holds as children. A record's links
   * to itself are left out: they never stop it being deleted. Read from the link index, so no
   * class is named.
   */
  async references(recordId: string): Promise<RecordReferences> {
    const db = this.#db;
    return db.transaction('r', db.links, db.summaries, db.records, async () => ({
      referencedBy: await referencesTo(db, [recordId]),
      children: await descendantsOf(db, recordId),
    }));
  }

  /**
   * What deleting `recordId` would do: the records it tombstones (it and its children), the links
   * to them from records that stay that block it, and the parents that stay that would list one
   * no more (DECISIONS › Delete rules). Throws when the record is not live.
   */
  async deletePreview(recordId: string): Promise<DeletePreview> {
    const db = this.#db;
    return db.transaction('r', db.links, db.summaries, db.records, async () => {
      const record = await db.summaries.get(recordId);
      if (record === undefined) throw new Error(`Record ${recordId} is not live`);
      const deleted = [record, ...(await descendantsOf(db, recordId))];
      const references = await referencesTo(
        db,
        deleted.map((row) => row.id),
      );
      return {
        deleted,
        blockers: references.filter((ref) => ref.blocksDelete),
        unlisted: references.filter((ref) => !ref.blocksDelete),
      };
    });
  }

  /** The switch ports linking to a port of `recordId`: the derived `switchLinks` field. */
  async switchLinksTo(recordId: string): Promise<LinkRow[]> {
    return (await this.linksTo(recordId)).filter((link) => link.kind === 'switchPort');
  }

  /**
   * The options of the reference field at `path` of a `classId` record holding `values`: live
   * records of the field's target class in `projectId`, by name, the record itself left out.
   * With `dependsOn` (Panel by Area), only targets whose field at that same path links to a
   * record chosen there; nothing chosen there filters nothing. Read from the schema, so no class
   * is named. User attributes are never linkable, so the class's own fields are read.
   */
  async referenceOptions(
    projectId: string,
    classId: string,
    path: string,
    values: Readonly<Record<string, unknown>>,
    recordId?: string,
  ): Promise<SummaryRow[]> {
    const definition = this.#schema.classes.get(classId);
    const field = definition === undefined ? undefined : findField(definition.fields, path);
    if (field?.type !== 'reference') throw new Error(`"${path}" is not a reference of ${classId}`);
    const db = this.#db;
    return db.transaction('r', db.summaries, db.links, async () => {
      const targets = await db.summaries
        .where('[projectId+classId]')
        .equals([projectId, field.target])
        .toArray();
      const chosen = field.dependsOn === undefined ? [] : valueAtPath(values, field.dependsOn);
      const filter = Array.isArray(chosen) && chosen.length > 0 ? chosen : undefined;
      const allowed =
        filter === undefined
          ? undefined
          : new Set(
              (await db.links.where('toRecordId').anyOf(filter.filter(isString)).toArray())
                .filter((link) => link.fromPath === field.dependsOn)
                .map((link) => link.fromRecordId),
            );
      return targets
        .filter((t) => t.id !== recordId && (allowed === undefined || allowed.has(t.id)))
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  /**
   * The ports of `projectId` a switch port may link to: ports on a Network whose VLAN is the
   * switch port's (so they have network config), and other switches' switch ports whatever their
   * VLAN (uplinks, DECISIONS › Uplinks). Ports already linked from a switch port, switch ports
   * that hold a link themselves, and the picking switch's own ports are left out. Read from every
   * port field of every class, so no class is named. A record that cannot be read is left out.
   */
  async portCandidates(
    projectId: string,
    { switchId, vlanId }: PickingSwitchPort,
  ): Promise<PortCandidate[]> {
    const db = this.#db;
    return db.transaction('r', db.records, db.links, async () => {
      const records = (await db.records.where('projectId').equals(projectId).toArray())
        .flatMap((row) => readableRecord(this.#schema, row))
        .filter((record) => !record.deleted);
      const networks = new Set(
        vlanId === undefined
          ? []
          : records.filter((r) => networkVlanId(r) === vlanId).map((network) => network.id),
      );
      const linked = new Set(
        (await db.links.where('projectId').equals(projectId).toArray())
          .filter((link) => link.kind === 'switchPort')
          .map((link) => `${link.toRecordId}|${link.toPortId ?? ''}`),
      );
      return records
        .filter((record) => record.id !== switchId)
        .flatMap((record) =>
          portsOf(record, this.#schema.classes.get(record.classId)).filter(
            (port) =>
              (port.uplink || (port.networkId !== undefined && networks.has(port.networkId))) &&
              !linked.has(`${record.id}|${port.portId}`),
          ),
        );
    });
  }

  /**
   * The record and port each of `links` points at, keyed by {@link linkedPortKey}. A link whose
   * record is missing, deleted or unreadable, or whose port is no longer on it, is left out, so
   * the form can say it is not found.
   */
  async linkedPorts(
    links: readonly { readonly recordId: string; readonly portId: string }[],
  ): Promise<Map<string, LinkedPort>> {
    const db = this.#db;
    const ids = [...new Set(links.map((link) => link.recordId))];
    const records = (await db.records.bulkGet(ids))
      .flatMap((row) => (row === undefined ? [] : readableRecord(this.#schema, row)))
      .filter((record) => !record.deleted);
    const found = new Map<string, LinkedPort>();
    for (const record of records) {
      const definition = this.#schema.classes.get(record.classId);
      if (definition === undefined) continue;
      const { name } = recordKeys(record.data);
      for (const port of recordPorts(definition, record.data)) {
        found.set(linkedPortKey({ recordId: record.id, portId: port.id }), {
          recordId: record.id,
          classId: record.classId,
          recordName: name,
          portNumber: port.number,
        });
      }
    }
    return new Map(
      links.flatMap((link) => {
        const key = linkedPortKey(link);
        const port = found.get(key);
        return port === undefined ? [] : [[key, port] as const];
      }),
    );
  }
}

/**
 * Every link to one of `ids` from a live record not among them, by record name, record ID, then
 * field path. Each is marked whether it blocks a delete.
 */
async function referencesTo(db: AtlasDatabase, ids: readonly string[]): Promise<Reference[]> {
  const inside = new Set(ids);
  const incoming = (
    await db.links
      .where('toRecordId')
      .anyOf([...ids])
      .toArray()
  ).filter((link) => !inside.has(link.fromRecordId));
  const from = await namesOf(db, [...new Set(incoming.map((link) => link.fromRecordId))]);
  return incoming
    .map((link): Reference => {
      const source = from.get(link.fromRecordId);
      return {
        recordId: link.fromRecordId,
        classId: source?.classId ?? '',
        recordName: source?.name ?? '',
        kind: link.kind,
        fromPath: link.fromPath,
        ...(link.fromRowId === undefined ? {} : { fromRowId: link.fromRowId }),
        toRecordId: link.toRecordId,
        ...(link.toPortId === undefined ? {} : { toPortId: link.toPortId }),
        blocksDelete: link.kind !== 'children',
      };
    })
    .sort(
      (a, b) =>
        a.recordName.localeCompare(b.recordName) ||
        a.recordId.localeCompare(b.recordId) ||
        a.fromPath.localeCompare(b.fromPath) ||
        a.toRecordId.localeCompare(b.toRecordId),
    );
}

/**
 * Class and name of each of `ids`, from its summary, or from its stored row (with no name) when it
 * has none, so a link from a record that cannot be read is still reported.
 */
async function namesOf(
  db: AtlasDatabase,
  ids: readonly string[],
): Promise<Map<string, { readonly classId: string; readonly name: string }>> {
  const names = new Map<string, { readonly classId: string; readonly name: string }>();
  const summaries = await db.summaries.bulkGet([...ids]);
  for (const summary of summaries) if (summary !== undefined) names.set(summary.id, summary);
  const missing = ids.filter((id) => !names.has(id));
  for (const row of await db.records.bulkGet(missing)) {
    if (row !== undefined) names.set(row.id, { classId: row.classId, name: '' });
  }
  return names;
}

/**
 * The live records in the children fields of `recordId`, and in theirs, breadth first. Each is
 * listed once, so a cycle of children ends. A child with no summary (tombstoned or missing) is
 * left out, with its own children.
 */
async function descendantsOf(db: AtlasDatabase, recordId: string): Promise<SummaryRow[]> {
  const found: SummaryRow[] = [];
  const seen = new Set([recordId]);
  let level = [recordId];
  while (level.length > 0) {
    const links = await db.links.where('fromRecordId').anyOf(level).toArray();
    const ids: string[] = [];
    for (const link of links) {
      if (link.kind !== 'children' || seen.has(link.toRecordId)) continue;
      seen.add(link.toRecordId);
      ids.push(link.toRecordId);
    }
    const children = (await db.summaries.bulkGet(ids)).filter((row) => row !== undefined);
    found.push(...children);
    level = children.map((child) => child.id);
  }
  return found;
}

/**
 * Every well-formed, unlinked port row in the port fields of `record` that apply to it: rows of
 * `ports` fields, and rows of `switchPorts` fields (as uplinks) that hold no link of their own.
 */
function portsOf(record: RecordRow, definition: ClassDefinition | undefined): PortCandidate[] {
  if (definition === undefined) return [];
  const { name } = recordKeys(record.data);
  return recordPorts(definition, record.data).flatMap((port): PortCandidate[] => {
    const common = {
      recordId: record.id,
      classId: record.classId,
      recordName: name,
      fieldPath: port.fieldPath,
      portId: port.id,
      portNumber: port.number,
    };
    const { networkId, vlanId, link } = port.row;
    if (port.fieldType === 'ports') {
      return typeof networkId === 'string' ? [{ ...common, uplink: false, networkId }] : [];
    }
    if (link !== undefined) return [];
    return [{ ...common, uplink: true, ...(typeof vlanId === 'number' ? { vlanId } : {}) }];
  });
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}
