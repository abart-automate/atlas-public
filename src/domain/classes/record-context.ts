/**
 * The validation context for the shipped classes: links are looked up among the project's records,
 * and port parameters come from the protocol of the Network each port is on.
 *
 * @packageDocumentation
 */
import type { ProtocolRegistry } from '../protocols/protocol-registry.ts';
import { valueAtPath } from '../schema/conditions.ts';
import type { NetworkFacts, NetworkPort } from '../validation/network-checks.ts';
import type { LinkedRecord, RecordValidationContext } from '../validation/validate-record.ts';
import { networkClass } from './site-classes.ts';

/**
 * The class of the records a port's network links to (DECISIONS › Port networks), for the form's
 * network picker, so the UI never names the class.
 */
export const PORT_NETWORK_CLASS_ID: string = networkClass.id;

/**
 * A context that finds other records with `lookup` and checks each port's parameters against its
 * Network's protocol in `protocols`. A port on an unknown network, or on one with no protocol yet,
 * is checked for shape only.
 */
export function recordValidationContext(
  protocols: ProtocolRegistry,
  lookup: (id: string) => LinkedRecord | undefined,
): RecordValidationContext {
  return {
    lookup,
    portParamsFor: (networkId) => {
      const network = lookup(networkId);
      if (network?.classId !== networkClass.id) return undefined;
      const protocolId = network.data['protocol'];
      return typeof protocolId === 'string' ? protocols.get(protocolId)?.portFields : undefined;
    },
  };
}

/**
 * What the network checks need about `network`: its chosen protocol from `protocols`, its settings
 * for it, and `ports`, the ports on it. Undefined when it is not a Network or has no known
 * protocol.
 */
export function networkFacts(
  protocols: ProtocolRegistry,
  network: LinkedRecord,
  ports: readonly NetworkPort[],
): NetworkFacts | undefined {
  if (network.classId !== networkClass.id) return undefined;
  const protocolId = network.data['protocol'];
  const protocol = typeof protocolId === 'string' ? protocols.get(protocolId) : undefined;
  if (protocol === undefined) return undefined;
  const settings = valueAtPath(network.data, `protocolConfig.${protocol.id}`);
  return { protocol, settings: isObject(settings) ? settings : {}, ports };
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Field ID of a protocol's VLAN setting, read from the Network's chosen protocol settings. */
export const NETWORK_VLAN_FIELD = 'vlanId';

/**
 * The VLAN of `network`: the VLAN ID in the settings of its chosen protocol. `undefined` when the
 * record is not a Network, or its protocol has no VLAN (only Ethernet does) or none is set.
 */
export function networkVlanId(network: LinkedRecord): number | undefined {
  if (network.classId !== networkClass.id) return undefined;
  const protocolId = network.data['protocol'];
  if (typeof protocolId !== 'string') return undefined;
  const vlan = valueAtPath(network.data, `protocolConfig.${protocolId}.${NETWORK_VLAN_FIELD}`);
  if (typeof vlan !== 'object' || vlan === null || !('value' in vlan)) return undefined;
  return typeof vlan.value === 'number' ? vlan.value : undefined;
}
