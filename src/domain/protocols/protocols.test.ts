import { describe, expect, it } from 'vitest';
import type { SimpleFieldDefinition } from '../fields/field-definition.ts';
import { emptyValueOf, valueSchemaOf } from '../fields/field-type-registry.ts';
import {
  createProtocolRegistry,
  protocolProblems,
  ProtocolRegistryError,
  type Protocol,
} from './protocol-registry.ts';
import { PROTOCOLS, V1_PROTOCOLS } from './protocols.ts';

const requiredIds = (fields: readonly SimpleFieldDefinition[]) =>
  fields.filter((field) => field.required).map((field) => field.id);

describe('v1 protocols', () => {
  it('are the six in the data model, in order', () => {
    expect(PROTOCOLS.all.map((protocol) => protocol.label)).toEqual([
      'Ethernet',
      'DH+',
      'Remote I/O',
      'Serial RS-232/485',
      'Profibus DP',
      'DeviceNet',
    ]);
  });

  it.each([
    ['ethernet', ['vlanId', 'subnetMask', 'gateway'], ['subnetMask'], ['ipAddress'], ['ipAddress']],
    ['dhPlus', ['baud'], ['baud'], ['nodeAddress'], ['nodeAddress']],
    ['remoteIo', ['baud'], ['baud'], ['rack', 'group'], ['rack']],
    ['serial', ['baud', 'parity', 'dataBits', 'stopBits'], ['baud'], ['nodeAddress'], []],
    ['profibusDp', ['baud'], ['baud'], ['address'], ['address']],
    ['deviceNet', ['baud'], ['baud'], ['macId'], ['macId']],
  ])(
    '%s has the fields and required (*) fields of the data model',
    (id, network, networkRequired, port, portRequired) => {
      const protocol = PROTOCOLS.get(id);
      expect(protocol?.networkFields.map((field) => field.id)).toEqual(network);
      expect(requiredIds(protocol?.networkFields ?? [])).toEqual(networkRequired);
      expect(protocol?.portFields.map((field) => field.id)).toEqual(port);
      expect(requiredIds(protocol?.portFields ?? [])).toEqual(portRequired);
    },
  );

  it('say which protocols they cover', () => {
    expect(PROTOCOLS.get('ethernet')?.covers).toContain('Modbus TCP');
    expect(PROTOCOLS.get('serial')?.covers).toContain('Modbus RTU');
  });

  it('start an Ethernet network on VLAN 1, which users can change', () => {
    const vlan = PROTOCOLS.get('ethernet')?.networkFields[0];
    expect(vlan && emptyValueOf(vlan)).toEqual({ value: 1 });
    expect(vlan && valueSchemaOf(vlan).safeParse({ value: 20 }).success).toBe(true);
    expect(vlan && valueSchemaOf(vlan).safeParse({ value: 4095 }).success).toBe(false);
  });

  it('give unknown IDs no protocol', () => {
    expect(PROTOCOLS.get('canopen')).toBeUndefined();
  });

  it('check values with the field-type rules', () => {
    const baud = PROTOCOLS.get('deviceNet')?.networkFields[0];
    expect(baud && valueSchemaOf(baud).safeParse('500k').success).toBe(true);
    expect(baud && valueSchemaOf(baud).safeParse('1M').success).toBe(false);
  });

  it('are sound', () => {
    expect(protocolProblems(V1_PROTOCOLS)).toEqual([]);
  });
});

describe('createProtocolRegistry', () => {
  /** A protocol added as data alone, as a user-added protocol will be. */
  const canOpen: Protocol = {
    id: 'canOpen',
    label: 'CANopen',
    networkFields: [
      {
        id: 'bitRate',
        type: 'number',
        label: 'Bit rate',
        unit: 'kbit/s',
        required: true,
        hidden: false,
      },
    ],
    portFields: [{ id: 'nodeId', type: 'number', label: 'Node ID', required: true, hidden: false }],
  };

  it('takes a new protocol with no code change', () => {
    const registry = createProtocolRegistry([...V1_PROTOCOLS, canOpen]);
    expect(registry.all).toHaveLength(7);
    expect(registry.get('canOpen')?.portFields[0]?.id).toBe('nodeId');
  });

  it('rejects unsound protocols, listing every problem', () => {
    const broken: Protocol = {
      ...canOpen,
      id: 'CAN',
      portFields: [
        ...canOpen.portFields,
        ...canOpen.portFields,
        { ...canOpen.portFields[0], id: 'Bad' } as SimpleFieldDefinition,
      ],
    };
    expect(() => createProtocolRegistry([canOpen, canOpen])).toThrow(ProtocolRegistryError);
    expect(protocolProblems([canOpen, canOpen])).toEqual(['canOpen: duplicate protocol']);
    expect(protocolProblems([broken])).toEqual([
      'CAN: protocol ID must be camelCase',
      'CAN: duplicate port field "nodeId"',
      'CAN.port.Bad: field ID must be camelCase',
    ]);
  });

  it('checks that address fields and subnet roles name fields of the right kind', () => {
    const ethernet = PROTOCOLS.get('ethernet');
    if (ethernet === undefined) throw new Error('no ethernet');
    expect(
      protocolProblems([
        { ...canOpen, addressFields: ['nodeId', 'bitRate'] },
        { ...canOpen, id: 'canTwo', addressFields: [] },
        { ...ethernet, subnet: { mask: 'gateway', gateway: 'vlanId', address: 'none' } },
      ]),
    ).toEqual([
      'canOpen: address field "bitRate" is not a port field',
      'canTwo: address fields are empty',
      'ethernet: subnet mask "gateway" must be a text field of format subnetMask',
      'ethernet: subnet gateway "vlanId" must be a text field of format ipv4',
      'ethernet: subnet address "none" must be a text field of format ipv4',
    ]);
  });
});
