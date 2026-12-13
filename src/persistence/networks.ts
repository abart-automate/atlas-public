/**
 * Networks as the network checks see them: each Network's protocol and settings, and the ports on
 * it, found through the link index (a port's Network is a link, DECISIONS › Port networks). Feeds
 * the validator's `networkOf` and the form's IP prefill.
 *
 * @packageDocumentation
 */
import {
  networkFacts,
  portPrefill,
  recordPorts,
  type NetworkFacts,
  type NetworkPort,
  type ProtocolRegistry,
  type SimpleFieldDefinition,
} from '../domain/index.ts';
import type { AtlasDatabase, RecordRow } from './database.ts';
import { readableRecord, type RecordSchema } from './stored-records.ts';

/** The port parameters of a Network's protocol, and their starting text. */
export interface PortForm {
  readonly fields: readonly SimpleFieldDefinition[];
  /** Starting text by parameter ID, such as `{ ipAddress: '192.168.1.' }`. */
  readonly prefill: Readonly<Record<string, string>>;
}

/** Questions about Networks, answered from stored records and the link index. */
export class NetworkQueries {
  readonly #db: AtlasDatabase;
  readonly #schema: RecordSchema;
  readonly #protocols: ProtocolRegistry;

  constructor(db: AtlasDatabase, schema: RecordSchema, protocols: ProtocolRegistry) {
    this.#db = db;
    this.#schema = schema;
    this.#protocols = protocols;
  }

  /**
   * The facts of each live Network among `networkIds`: its protocol, its settings and the ports
   * stored on it, from every live record. A Network that is missing, tombstoned, cannot be read
   * or has no known protocol is left out, so ports on it are not checked.
   */
  async facts(networkIds: readonly string[]): Promise<Map<string, NetworkFacts>> {
    const db = this.#db;
    const ids = [...new Set(networkIds)];
    return db.transaction('r', db.records, db.links, async () => {
      const found = new Map<string, NetworkFacts>();
      const networks = (await db.records.bulkGet(ids))
        .flatMap((row) => (row === undefined ? [] : readableRecord(this.#schema, row)))
        .filter((network) => !network.deleted);
      for (const network of networks) {
        const facts = networkFacts(this.#protocols, network, await this.#portsOn(network.id));
        if (facts !== undefined) found.set(network.id, facts);
      }
      return found;
    });
  }

  /**
   * The starting text of a new port's parameters on Network `networkId`, such as the IP address
   * prefix `192.168.1.`. For the form only: never stored for the user (DECISIONS › IP prefill).
   * Empty when the Network is unknown or has no valid subnet.
   */
  async portPrefill(networkId: string): Promise<Readonly<Record<string, string>>> {
    return (await this.portForm(networkId))?.prefill ?? {};
  }

  /**
   * What the form needs to edit a port on Network `networkId`: the port parameters its protocol
   * asks for, and their starting text (see {@link portPrefill}). Undefined when the Network is
   * unknown, deleted or has no protocol yet, so the port's parameters cannot be edited.
   */
  async portForm(networkId: string): Promise<PortForm | undefined> {
    const facts = (await this.facts([networkId])).get(networkId);
    if (facts === undefined) return undefined;
    return {
      fields: facts.protocol.portFields,
      prefill: portPrefill(facts.protocol, facts.settings),
    };
  }

  /** The ports stored on `networkId`, from the live records whose ports link to it. */
  async #portsOn(networkId: string): Promise<NetworkPort[]> {
    const db = this.#db;
    const links = await db.links.where('toRecordId').equals(networkId).toArray();
    const holders = [
      ...new Set(links.filter((l) => l.kind === 'portNetwork').map((l) => l.fromRecordId)),
    ];
    const records = (await db.records.bulkGet(holders))
      .flatMap((row) => (row === undefined ? [] : readableRecord(this.#schema, row)))
      .filter((record) => !record.deleted);
    return portsByNetwork(this.#schema, records).get(networkId) ?? [];
  }
}

/**
 * The ports of `records` (current versions, live), grouped by the Network each is on. Ports on no
 * Network are left out, as are switch ports, which have none.
 */
export function portsByNetwork(
  schema: RecordSchema,
  records: readonly RecordRow[],
): Map<string, NetworkPort[]> {
  const byNetwork = new Map<string, NetworkPort[]>();
  for (const record of records) {
    const definition = schema.classes.get(record.classId);
    if (definition === undefined) continue;
    for (const port of recordPorts(definition, record.data)) {
      if (port.fieldType !== 'ports' || port.networkId === '') continue;
      const list = byNetwork.get(port.networkId) ?? [];
      list.push({ recordId: record.id, portId: port.id, params: port.params });
      byNetwork.set(port.networkId, list);
    }
  }
  return byNetwork;
}
