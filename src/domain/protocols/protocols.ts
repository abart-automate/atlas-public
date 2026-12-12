/**
 * The v1 protocols. Fields marked `*` in the data model are required by default; option lists and
 * number formats it does not give were signed off at gate G1.
 *
 * @packageDocumentation
 */
import {
  VLAN_ID_LIMITS,
  type EnumField,
  type NumberField,
  type TextField,
  type TextFormat,
} from '../fields/field-definition.ts';
import { createProtocolRegistry, type Protocol } from './protocol-registry.ts';

function text(id: string, label: string, required: boolean, format?: TextFormat): TextField {
  return { id, type: 'text', label, required, hidden: false, ...(format && { format }) };
}

function number(id: string, label: string, required: boolean): NumberField {
  return { id, type: 'number', label, required, hidden: false };
}

/** A pick-list whose options are their own labels, such as baud rates. */
function choice(
  id: string,
  label: string,
  required: boolean,
  values: readonly string[],
): EnumField {
  return {
    id,
    type: 'enum',
    label,
    required,
    hidden: false,
    options: values.map((value) => ({ value, label: value })),
  };
}

/** Baud rate pick-list; every protocol but Ethernet requires one. */
function baud(values: readonly string[]): EnumField {
  return choice('baud', 'Baud rate', true, values);
}

/** The six v1 protocols. Modbus TCP is Ethernet; Modbus RTU is Serial. */
export const V1_PROTOCOLS: readonly Protocol[] = [
  {
    id: 'ethernet',
    label: 'Ethernet',
    covers: 'EtherNet/IP, Modbus TCP',
    networkFields: [
      { ...number('vlanId', 'VLAN ID', false), ...VLAN_ID_LIMITS, default: 1 },
      text('subnetMask', 'Subnet mask', true, 'subnetMask'),
      text('gateway', 'Gateway', false, 'ipv4'),
    ],
    portFields: [text('ipAddress', 'IP address', true, 'ipv4')],
    addressFields: ['ipAddress'],
    subnet: { mask: 'subnetMask', gateway: 'gateway', address: 'ipAddress' },
  },
  {
    id: 'dhPlus',
    label: 'DH+',
    networkFields: [baud(['57.6k', '115.2k', '230.4k'])],
    portFields: [text('nodeAddress', 'Node address', true)],
    addressFields: ['nodeAddress'],
  },
  {
    id: 'remoteIo',
    label: 'Remote I/O',
    networkFields: [baud(['57.6k', '115.2k', '230.4k'])],
    // Rack is text, as Remote I/O rack addresses are octal (G1).
    portFields: [text('rack', 'Rack', true), number('group', 'Group', false)],
    addressFields: ['rack', 'group'],
  },
  {
    id: 'serial',
    label: 'Serial RS-232/485',
    covers: 'Modbus RTU',
    networkFields: [
      baud(['1200', '2400', '4800', '9600', '19200', '38400', '57600', '115200']),
      choice('parity', 'Parity', false, ['None', 'Even', 'Odd']),
      choice('dataBits', 'Data bits', false, ['7', '8']),
      choice('stopBits', 'Stop bits', false, ['1', '2']),
    ],
    portFields: [number('nodeAddress', 'Node address', false)],
    addressFields: ['nodeAddress'],
  },
  {
    id: 'profibusDp',
    label: 'Profibus DP',
    networkFields: [
      baud(['9.6k', '19.2k', '45.45k', '93.75k', '187.5k', '500k', '1.5M', '3M', '6M', '12M']),
    ],
    portFields: [number('address', 'Address', true)],
    addressFields: ['address'],
  },
  {
    id: 'deviceNet',
    label: 'DeviceNet',
    networkFields: [baud(['125k', '250k', '500k'])],
    portFields: [number('macId', 'MAC ID', true)],
    addressFields: ['macId'],
  },
];

/** The protocols the app ships with. */
export const PROTOCOLS = createProtocolRegistry(V1_PROTOCOLS);
