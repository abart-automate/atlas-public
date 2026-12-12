/**
 * Warnings about text formats and network addressing: an IPv4 address or mask that is not one, a
 * port outside its Network's subnet, and two ports on one Network with the same address. All are
 * warnings, never errors (DECISIONS › Validation, IP format). Read from field formats and protocol
 * data, so no class or protocol is named.
 *
 * @packageDocumentation
 */
import { formatWarning, formatSubnet, inSubnet, parseIpv4 } from '../protocols/ipv4.ts';
import { addressKey, networkSubnet } from '../protocols/addressing.ts';
import type { Protocol } from '../protocols/protocol-registry.ts';
import type { FieldDefinition, SimpleFieldDefinition } from '../fields/field-definition.ts';
import { fieldPath } from '../fields/field-type-registry.ts';
import { recordPorts } from '../relationships/record-ports.ts';
import { applicableFields, valueAtPath } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { walkFields } from '../schema/field-tree.ts';
import type { RecordIssue } from './validate-record.ts';

/** A port on a Network, from any record. */
export interface NetworkPort {
  readonly recordId: string;
  readonly portId: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** What the network checks need to know about a Network a port is on. */
export interface NetworkFacts {
  readonly protocol: Protocol;
  /** The Network's settings for its protocol. */
  readonly settings: Readonly<Record<string, unknown>>;
  /** The ports on it, as stored; the record being checked is read from its own values instead. */
  readonly ports: readonly NetworkPort[];
}

/** A warning for each applicable text field in `data` whose text fails its format. */
export function formatWarnings(
  fields: readonly FieldDefinition[],
  data: Readonly<Record<string, unknown>>,
): RecordIssue[] {
  const warnings: RecordIssue[] = [];
  walkFields(applicableFields(fields, data), (path, field) => {
    warnings.push(...formatIssue(path, field, valueAtPath(data, path)));
  });
  return warnings;
}

/**
 * Warnings about the ports of record `recordId` (class `definition`, holding `data`) on Networks
 * `networkOf` knows: parameter formats, the subnet, and addresses another port on the same
 * Network has (DECISIONS › Duplicate IP and node scope, Duplicate addresses, Subnet base).
 */
export function networkWarnings(
  definition: ClassDefinition,
  recordId: string,
  data: Readonly<Record<string, unknown>>,
  networkOf: (networkId: string) => NetworkFacts | undefined,
): RecordIssue[] {
  const warnings: RecordIssue[] = [];
  const own = recordPorts(definition, data).filter((port) => port.fieldType === 'ports');
  for (const port of own) {
    const facts = port.networkId === '' ? undefined : networkOf(port.networkId);
    if (facts === undefined) continue;
    const { protocol } = facts;
    const at = `${port.fieldPath}.${String(port.index)}.params`;
    for (const field of protocol.portFields) {
      warnings.push(...formatIssue(fieldPath(at, field.id), field, port.params[field.id]));
    }

    const subnet = networkSubnet(protocol, facts.settings);
    const address = protocol.subnet && port.params[protocol.subnet.address];
    const ip = typeof address === 'string' ? parseIpv4(address) : undefined;
    if (protocol.subnet && subnet && ip !== undefined && !inSubnet(ip, subnet)) {
      warnings.push({
        path: fieldPath(at, protocol.subnet.address),
        message: `Outside the network's subnet ${formatSubnet(subnet)}`,
      });
    }

    const key = addressKey(protocol, port.params);
    const [first] = protocol.addressFields ?? [];
    if (key === undefined || first === undefined) continue;
    const others = [
      ...facts.ports.filter((other) => other.recordId !== recordId),
      ...own
        .filter((other) => other.networkId === port.networkId && other !== port)
        .map((other) => ({ recordId, portId: other.id, params: other.params })),
    ];
    if (others.some((other) => addressKey(protocol, other.params) === key)) {
      warnings.push({
        path: fieldPath(at, first),
        message: `Another port on this network has the same ${addressLabel(protocol)}`,
      });
    }
  }
  return warnings;
}

/** The labels of a protocol's address fields: `IP address`, `rack and group`. */
function addressLabel(protocol: Protocol): string {
  return (protocol.addressFields ?? [])
    .map((id) => protocol.portFields.find((field) => field.id === id)?.label ?? id)
    .map((label, index) => (index === 0 ? label : label.toLowerCase()))
    .join(' and ');
}

/** The format warning of a text field holding `value`, if any. */
function formatIssue(
  path: string,
  field: FieldDefinition | SimpleFieldDefinition,
  value: unknown,
): RecordIssue[] {
  if (field.type !== 'text' || field.format === undefined || typeof value !== 'string') return [];
  const message = formatWarning(field.format, value);
  return message === undefined ? [] : [{ path, message }];
}
