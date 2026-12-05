/**
 * The validation context for the shipped classes: links are looked up among the project's records,
 * and port parameters come from the protocol of the Network each port is on.
 *
 * @packageDocumentation
 */
import type { ProtocolRegistry } from '../protocols/protocol-registry.ts';
import type { LinkedRecord, RecordValidationContext } from '../validation/validate-record.ts';
import { networkClass } from './site-classes.ts';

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
