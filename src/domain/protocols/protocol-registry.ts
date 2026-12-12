/**
 * The protocol registry: each network protocol's settings and port parameters, as field
 * definitions. Protocols are data, so adding one (later, a user-added one) needs no code change.
 *
 * @packageDocumentation
 */
import { definitionProblems } from '../fields/check-definition.ts';
import type { SimpleFieldDefinition } from '../fields/field-definition.ts';

/** One network protocol. */
export interface Protocol {
  /** Permanent ID, such as `ethernet`. */
  readonly id: string;
  readonly label: string;
  /** Protocols it covers, such as Modbus TCP for Ethernet; shown as help. */
  readonly covers?: string;
  /** Settings of a Network that uses the protocol, such as the subnet mask. */
  readonly networkFields: readonly SimpleFieldDefinition[];
  /** Parameters of each port on such a network, such as the IP address. */
  readonly portFields: readonly SimpleFieldDefinition[];
  /**
   * The port parameters that together make a port's address, such as the IP address, or Remote
   * I/O's rack and group. Two ports on one Network with the same address get a warning
   * (DECISIONS › Duplicate addresses).
   */
  readonly addressFields?: readonly string[];
  /**
   * IPv4 addressing: the network settings holding the subnet mask and the gateway, and the port
   * parameter holding the address. Ports outside the gateway's subnet get a warning, and a new
   * address starts with the subnet's prefix (DECISIONS › Subnet base).
   */
  readonly subnet?: ProtocolSubnet;
}

/** Which fields of a protocol hold its IPv4 addressing. */
export interface ProtocolSubnet {
  /** Network setting with format `subnetMask`. */
  readonly mask: string;
  /** Network setting with format `ipv4`. */
  readonly gateway: string;
  /** Port parameter with format `ipv4`. */
  readonly address: string;
}

/** A checked set of protocols with lookup by ID. */
export interface ProtocolRegistry {
  /** Every protocol, in display order. */
  readonly all: readonly Protocol[];
  /** The protocol with this ID, or `undefined`. */
  readonly get: (id: string) => Protocol | undefined;
}

/** Thrown when a protocol list is unsound; lists every problem found. */
export class ProtocolRegistryError extends Error {
  /** Every problem found. */
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Protocol registry is not sound:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'ProtocolRegistryError';
    this.problems = problems;
  }
}

/** Every problem with a protocol list: IDs, and each field list's definitions. */
export function protocolProblems(protocols: readonly Protocol[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const protocol of protocols) {
    if (!/^[a-z][A-Za-z0-9]*$/.test(protocol.id)) {
      problems.push(`${protocol.id}: protocol ID must be camelCase`);
    }
    if (seen.has(protocol.id)) problems.push(`${protocol.id}: duplicate protocol`);
    seen.add(protocol.id);
    for (const [list, fields] of [
      ['network', protocol.networkFields],
      ['port', protocol.portFields],
    ] as const) {
      const ids = fields.map((field) => field.id);
      for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index))) {
        problems.push(`${protocol.id}: duplicate ${list} field "${id}"`);
      }
      for (const field of fields) {
        problems.push(...definitionProblems(field, `${protocol.id}.${list}`));
      }
    }
    problems.push(...addressingProblems(protocol));
  }
  return problems;
}

/** Problems with a protocol's address fields and subnet: each must name a field of its kind. */
function addressingProblems(protocol: Protocol): string[] {
  const problems: string[] = [];
  const find = (fields: readonly SimpleFieldDefinition[], id: string) =>
    fields.find((field) => field.id === id);
  for (const id of protocol.addressFields ?? []) {
    if (find(protocol.portFields, id) === undefined) {
      problems.push(`${protocol.id}: address field "${id}" is not a port field`);
    }
  }
  if (protocol.addressFields?.length === 0) {
    problems.push(`${protocol.id}: address fields are empty`);
  }
  const { subnet } = protocol;
  if (subnet === undefined) return problems;
  const roles = [
    ['mask', protocol.networkFields, subnet.mask, 'subnetMask'],
    ['gateway', protocol.networkFields, subnet.gateway, 'ipv4'],
    ['address', protocol.portFields, subnet.address, 'ipv4'],
  ] as const;
  for (const [role, fields, id, format] of roles) {
    const field = find(fields, id);
    if (field?.type !== 'text' || field.format !== format) {
      problems.push(
        `${protocol.id}: subnet ${role} "${id}" must be a text field of format ${format}`,
      );
    }
  }
  return problems;
}

/** Builds a registry from `protocols`. Throws a {@link ProtocolRegistryError} if any is unsound. */
export function createProtocolRegistry(protocols: readonly Protocol[]): ProtocolRegistry {
  const problems = protocolProblems(protocols);
  if (problems.length > 0) throw new ProtocolRegistryError(problems);
  const byId = new Map(protocols.map((protocol) => [protocol.id, protocol]));
  return { all: protocols, get: (id) => byId.get(id) };
}
