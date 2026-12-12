/**
 * A protocol's addressing applied to a Network's settings and its ports' parameters: the subnet,
 * a port's address for the duplicate check, and the starting text of a new port's parameters.
 * Read from the protocol's data, so no protocol is named.
 *
 * @packageDocumentation
 */
import { addressPrefix, subnetOf, type Subnet } from './ipv4.ts';
import type { Protocol } from './protocol-registry.ts';

/** Values keyed by field ID: a Network's settings for its protocol, or a port's parameters. */
type Values = Readonly<Record<string, unknown>>;

/** The subnet of a Network on `protocol` with `settings`: gateway and mask, when both are valid. */
export function networkSubnet(protocol: Protocol, settings: Values): Subnet | undefined {
  const { subnet } = protocol;
  if (subnet === undefined) return undefined;
  const gateway = settings[subnet.gateway];
  const mask = settings[subnet.mask];
  return typeof gateway === 'string' && typeof mask === 'string'
    ? subnetOf(gateway, mask)
    : undefined;
}

/**
 * The address of a port with `params` on `protocol`, as a key for comparing ports: its address
 * fields' values, text trimmed and numbers without their unit. Undefined when the protocol has no
 * address fields or every one is blank.
 */
export function addressKey(protocol: Protocol, params: Values): string | undefined {
  const fields = protocol.addressFields ?? [];
  const parts = fields.map((id) => plain(params[id]));
  return parts.every((part) => part === undefined) ? undefined : JSON.stringify(parts);
}

/**
 * The starting text of a new port's parameters on a Network with `settings`: the IP address
 * starts with the subnet's prefix (`192.168.1.`). Only for the form to start from: it is never
 * stored for the user, so a prefix alone never completes a required field (DECISIONS › IP
 * prefill). Empty when the Network has no valid subnet.
 */
export function portPrefill(
  protocol: Protocol,
  settings: Values,
): Readonly<Record<string, string>> {
  const subnet = networkSubnet(protocol, settings);
  if (subnet === undefined || protocol.subnet === undefined) return {};
  const prefix = addressPrefix(subnet);
  return prefix === '' ? {} : { [protocol.subnet.address]: prefix };
}

/** A parameter value reduced to what makes it the same address; blank is undefined. */
function plain(value: unknown): unknown {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value.trim();
  if (typeof value === 'object' && value !== null && 'value' in value) return value.value;
  return value ?? undefined;
}
