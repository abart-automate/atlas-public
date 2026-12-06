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
  linkKey,
  networkVlanId,
  recordKeys,
  recordLinks,
  valueAtPath,
  walkFields,
  type ClassDefinition,
} from '../domain/index.ts';
import type { AtlasDatabase, LinkRow, RecordRow } from './database.ts';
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
  /** Path of the ports field, such as `ports` or `managementPort`. */
  readonly fieldPath: string;
  readonly portId: string;
  readonly portNumber: string;
  readonly networkId: string;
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
   * The ports of `projectId` a switch port on `vlanId` may link to: ports on a Network whose VLAN
   * is `vlanId` (so they have network config), not already linked from a switch port. Read from
   * every port field of every class, so no class is named. A record that cannot be read is left
   * out.
   */
  async portCandidates(projectId: string, vlanId: number): Promise<PortCandidate[]> {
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
      return records.flatMap((record) =>
        portsOf(record, this.#schema.classes.get(record.classId)).filter(
          (port) => networks.has(port.networkId) && !linked.has(`${record.id}|${port.portId}`),
        ),
      );
    });
  }
}

/** Every well-formed port row in the port fields of `record` that apply to it. */
function portsOf(record: RecordRow, definition: ClassDefinition | undefined): PortCandidate[] {
  if (definition === undefined) return [];
  const { name } = recordKeys(record.data);
  const ports: PortCandidate[] = [];
  walkFields(applicableFields(definition.fields, record.data), (path, field) => {
    if (field.type !== 'ports') return;
    const rows = valueAtPath(record.data, path);
    if (!Array.isArray(rows)) return;
    const items: unknown[] = rows;
    for (const row of items) {
      if (!isObject(row)) continue;
      const { id, number, networkId } = row;
      if (typeof id !== 'string' || typeof networkId !== 'string') continue;
      ports.push({
        recordId: record.id,
        classId: record.classId,
        recordName: name,
        fieldPath: path,
        portId: id,
        portNumber: typeof number === 'string' ? number : '',
        networkId,
      });
    }
  });
  return ports;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
