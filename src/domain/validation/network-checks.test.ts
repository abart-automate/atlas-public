import { describe, expect, it } from 'vitest';
import { networkFacts } from '../classes/record-context.ts';
import { deviceClass } from '../classes/device-classes.ts';
import { networkClass } from '../classes/site-classes.ts';
import { networkSwitchClass } from '../classes/equipment-classes.ts';
import { addressKey, portPrefill } from '../protocols/addressing.ts';
import { PROTOCOLS } from '../protocols/protocols.ts';
import { recordPorts } from '../relationships/record-ports.ts';
import type { NetworkFacts, NetworkPort } from './network-checks.ts';
import { fixedFieldIssues, validateRecord, type LinkedRecord } from './validate-record.ts';
import { renderCatalogue } from '../catalogue/render-catalogue.ts';

const ethernet = (subnetMask: string, gateway?: string): LinkedRecord => ({
  classId: 'network',
  data: {
    protocol: 'ethernet',
    protocolConfig: { ethernet: { subnetMask, ...(gateway === undefined ? {} : { gateway }) } },
  },
});
const remoteIo: LinkedRecord = {
  classId: 'network',
  data: { protocol: 'remoteIo', protocolConfig: { remoteIo: { baud: '57.6k' } } },
};
const port = (id: string, networkId: string, params: Record<string, unknown>) => ({
  id,
  number: id,
  networkId,
  params,
});

/** Validates a Device holding `ports`, with Networks `networks` and the ports stored on them. */
function warningsFor(
  ports: readonly unknown[],
  networks: Readonly<Record<string, LinkedRecord>>,
  stored: Readonly<Record<string, readonly NetworkPort[]>> = {},
) {
  const networkOf = (id: string): NetworkFacts | undefined => {
    const network = networks[id];
    return network && networkFacts(PROTOCOLS, network, stored[id] ?? []);
  };
  return validateRecord(deviceClass, { id: 'd1', data: { ports } }, { networkOf }).warnings;
}

describe('network warnings', () => {
  const lan = { n1: ethernet('255.255.255.0', '192.168.1.1') };

  it('flag an IP address that is not one, or is outside the subnet', () => {
    expect(
      warningsFor(
        [
          port('e1', 'n1', { ipAddress: '192.168.1.' }),
          port('e2', 'n1', { ipAddress: '192.168.2.7' }),
          port('e3', 'n1', { ipAddress: '192.168.1.7' }),
          port('e4', 'n1', { ipAddress: '' }),
        ],
        lan,
      ),
    ).toEqual([
      { path: 'ports.0.params.ipAddress', message: 'Not a valid IPv4 address' },
      {
        path: 'ports.1.params.ipAddress',
        message: "Outside the network's subnet 192.168.1.0/24",
      },
    ]);
  });

  it('skip the subnet without a gateway, and ports on unknown Networks', () => {
    expect(
      warningsFor(
        [
          port('e1', 'n1', { ipAddress: '10.0.0.1' }),
          port('e2', 'nX', { ipAddress: 'x' }),
          port('e3', '', {}),
        ],
        { n1: ethernet('255.255.255.0') },
      ),
    ).toEqual([]);
  });

  it('flag an address another port on the same Network has, from any record', () => {
    const stored = {
      n1: [
        { recordId: 'd2', portId: 'x1', params: { ipAddress: ' 192.168.1.20 ' } },
        { recordId: 'd1', portId: 'e9', params: { ipAddress: '192.168.1.30' } },
      ],
    };
    const warnings = warningsFor(
      [
        port('e1', 'n1', { ipAddress: '192.168.1.20' }),
        port('e2', 'n1', { ipAddress: '192.168.1.30' }),
        port('e3', 'n1', { ipAddress: '192.168.1.40' }),
        port('e4', 'n1', { ipAddress: '192.168.1.40' }),
        port('e5', 'n2', { ipAddress: '192.168.1.20' }),
      ],
      { ...lan, n2: ethernet('255.255.255.0', '192.168.1.1') },
      stored,
    );
    // e2 matches only the stored copy of this record, which its own values replace.
    expect(warnings.map((w) => w.path)).toEqual([
      'ports.0.params.ipAddress',
      'ports.2.params.ipAddress',
      'ports.3.params.ipAddress',
    ]);
    expect(warnings[0]?.message).toBe('Another port on this network has the same IP address');
  });

  it('compare every address field together (Remote I/O rack and group)', () => {
    const warnings = warningsFor(
      [
        port('e1', 'r1', { rack: '1', group: { value: 0 } }),
        port('e2', 'r1', { rack: '1', group: { value: 4 } }),
        port('e3', 'r1', { rack: '1', group: { value: 4, unit: '' } }),
      ],
      { r1: remoteIo },
    );
    expect(warnings).toEqual([
      {
        path: 'ports.1.params.rack',
        message: 'Another port on this network has the same Rack and group',
      },
      {
        path: 'ports.2.params.rack',
        message: 'Another port on this network has the same Rack and group',
      },
    ]);
  });

  it('are not checked without the Networks', () => {
    const data = {
      ports: [
        port('e1', 'n1', { ipAddress: '1.2.3.4' }),
        port('e2', 'n1', { ipAddress: '1.2.3.4' }),
      ],
    };
    expect(validateRecord(deviceClass, { id: 'd1', data }).warnings).toEqual([]);
  });
});

describe('format warnings', () => {
  it("flag a Network's own mask and gateway", () => {
    const data = {
      name: 'Plant',
      protocol: 'ethernet',
      protocolConfig: { ethernet: { subnetMask: '255.0.255.0', gateway: '192.168.1' } },
    };
    expect(validateRecord(networkClass, { id: 'n1', data })).toEqual({
      errors: [],
      warnings: [
        { path: 'protocolConfig.ethernet.subnetMask', message: 'Not a valid subnet mask' },
        { path: 'protocolConfig.ethernet.gateway', message: 'Not a valid IPv4 address' },
      ],
    });
  });
});

describe('networkFacts', () => {
  it('reads a Network and its protocol, and nothing else', () => {
    expect(networkFacts(PROTOCOLS, ethernet('255.255.255.0'), [])?.settings).toEqual({
      subnetMask: '255.255.255.0',
    });
    expect(networkFacts(PROTOCOLS, { classId: 'device', data: {} }, [])).toBeUndefined();
    expect(networkFacts(PROTOCOLS, { classId: 'network', data: {} }, [])).toBeUndefined();
    expect(
      networkFacts(PROTOCOLS, { classId: 'network', data: { protocol: 'dhPlus' } }, [])?.settings,
    ).toEqual({});
  });
});

describe('addressing', () => {
  const protocol = (id: string) => {
    const found = PROTOCOLS.get(id);
    if (found === undefined) throw new Error(id);
    return found;
  };

  it('prefills an IP address with the subnet prefix, and nothing without one', () => {
    const settings = { subnetMask: '255.255.255.0', gateway: '192.168.1.1' };
    expect(portPrefill(protocol('ethernet'), settings)).toEqual({ ipAddress: '192.168.1.' });
    expect(portPrefill(protocol('ethernet'), { ...settings, subnetMask: '128.0.0.0' })).toEqual({});
    expect(portPrefill(protocol('ethernet'), { subnetMask: '255.255.255.0' })).toEqual({});
    expect(portPrefill(protocol('dhPlus'), settings)).toEqual({});
  });

  it('keys an address by its fields, blank when every one is', () => {
    expect(addressKey(protocol('remoteIo'), { rack: '2' })).toBe('["2",null]');
    expect(addressKey(protocol('remoteIo'), { rack: ' ', group: undefined })).toBeUndefined();
    expect(addressKey(protocol('serial'), { nodeAddress: { value: 3 } })).toBe('[3]');
    expect(
      addressKey({ id: 'x', label: 'X', networkFields: [], portFields: [] }, {}),
    ).toBeUndefined();
  });
});

describe('recordPorts', () => {
  it('lists well-formed port rows with where they sit, in field order', () => {
    const e1 = port('e1', 'n1', {});
    expect(
      recordPorts(deviceClass, { ports: [e1, { id: 'e2' }, { number: '3' }, 'junk'] }),
    ).toEqual([
      {
        fieldType: 'ports',
        fieldPath: 'ports',
        index: 0,
        id: 'e1',
        number: 'e1',
        networkId: 'n1',
        params: {},
        row: e1,
      },
      {
        fieldType: 'ports',
        fieldPath: 'ports',
        index: 1,
        id: 'e2',
        number: '',
        networkId: '',
        params: {},
        row: { id: 'e2' },
      },
    ]);
    expect(recordPorts(deviceClass, { ports: 'none' })).toEqual([]);
  });

  it('lists switch ports too, with no Network or parameters of their own', () => {
    const m1 = port('m1', 'n1', { ipAddress: '10.0.0.2' });
    const r1 = { id: 'r1', number: '1', vlanId: 5, networkId: 'n9', params: { x: 1 } };
    expect(
      recordPorts(networkSwitchClass, { managementPort: [m1], switchPorts: [r1] }).map((p) => [
        p.fieldType,
        p.fieldPath,
        p.networkId,
        p.params,
      ]),
    ).toEqual([
      ['switchPorts', 'switchPorts', '', {}],
      ['ports', 'managementPort', 'n1', { ipAddress: '10.0.0.2' }],
    ]);
  });
});

describe('fixedFieldIssues', () => {
  it("refuses changing or clearing a fixed field's value, but not setting it", () => {
    const set = { protocol: 'ethernet' };
    expect(fixedFieldIssues(networkClass, set, { protocol: 'dhPlus' })).toEqual([
      { path: 'protocol', message: 'Cannot be changed once set' },
    ]);
    expect(fixedFieldIssues(networkClass, set, {})).toHaveLength(1);
    expect(fixedFieldIssues(networkClass, set, set)).toEqual([]);
    expect(fixedFieldIssues(networkClass, {}, { protocol: 'dhPlus' })).toEqual([]);
  });

  it('shows in the catalogue', () => {
    const row = renderCatalogue([networkClass], [])
      .split('\n')
      .find((line) => line.startsWith('| `protocol` |'));
    expect(row).toContain('fixed once set');
  });
});
