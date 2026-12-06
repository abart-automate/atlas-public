/**
 * The link index: one row per link a record makes (reference, children, switch port), written in
 * the same transaction as the record. The other side of every link is found here, so it is never
 * stored twice (DECISIONS › Links store). Feeds the derived `switchLinks` field and the switch port
 * picker; the reference and delete rules use it too (D1, D2).
 *
 * @packageDocumentation
 */
import {
  applicableFields,
  findField,
  linkKey,
  networkVlanId,
  recordKeys,
  recordLinks,
  valueAtPath,
  walkFields,
  type ClassDefinition,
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

/** The switch port a picker is choosing for: its switch and its VLAN. */
export interface PickingSwitchPort {
  readonly switchId: string;
  readonly vlanId: number;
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
        records.filter((r) => networkVlanId(r) === vlanId).map((network) => network.id),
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
}

/**
 * Every well-formed, unlinked port row in the port fields of `record` that apply to it: rows of
 * `ports` fields, and rows of `switchPorts` fields (as uplinks) that hold no link of their own.
 */
function portsOf(record: RecordRow, definition: ClassDefinition | undefined): PortCandidate[] {
  if (definition === undefined) return [];
  const { name } = recordKeys(record.data);
  const ports: PortCandidate[] = [];
  walkFields(applicableFields(definition.fields, record.data), (path, field) => {
    if (field.type !== 'ports' && field.type !== 'switchPorts') return;
    const rows = valueAtPath(record.data, path);
    if (!Array.isArray(rows)) return;
    const items: unknown[] = rows;
    for (const row of items) {
      if (!isObject(row) || typeof row['id'] !== 'string') continue;
      const { id, number, networkId, vlanId, link } = row;
      const common = {
        recordId: record.id,
        classId: record.classId,
        recordName: name,
        fieldPath: path,
        portId: id,
        portNumber: typeof number === 'string' ? number : '',
      };
      if (field.type === 'ports' && typeof networkId === 'string') {
        ports.push({ ...common, uplink: false, networkId });
      } else if (field.type === 'switchPorts' && link === undefined) {
        ports.push({ ...common, uplink: true, ...(typeof vlanId === 'number' ? { vlanId } : {}) });
      }
    }
  });
  return ports;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}
