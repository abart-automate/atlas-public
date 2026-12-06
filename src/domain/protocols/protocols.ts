/**
 * The v1 protocols. Fields marked `*` in the data model are required by default; option lists and
 * number formats it does not give are proposed, for sign-off at gate G1.
 *
 * @packageDocumentation
 */
import {
  VLAN_ID_LIMITS,
  type EnumField,
  type NumberField,
  type TextField,
} from '../fields/field-definition.ts';
import { createProtocolRegistry, type Protocol } from './protocol-registry.ts';

function text(id: string, label: string, required: boolean, proposed?: string): TextField {
  const field: TextField = { id, type: 'text', label, required, hidden: false };
  return proposed === undefined ? field : { ...field, proposed };
}

function number(id: string, label: string, required: boolean, proposed?: string): NumberField {
  const field: NumberField = { id, type: 'number', label, required, hidden: false };
  return proposed === undefined ? field : { ...field, proposed };
}

/** A pick-list whose options are their own labels, such as baud rates. */
function choice(
  id: string,
  label: string,
  required: boolean,
  values: readonly string[],
  proposed?: string,
): EnumField {
  const field: EnumField = {
    id,
    type: 'enum',
    label,
    required,
    hidden: false,
    options: values.map((value) => ({ value, label: value })),
  };
  return proposed === undefined ? field : { ...field, proposed };
}

/** Baud rate pick-list; every protocol but Ethernet requires one. */
function baud(values: readonly string[]): EnumField {
  return choice('baud', 'Baud rate', true, values, `Options: ${values.join(', ')}`);
}

const IP_NOTE = 'Free text; format, duplicate and subnet checks come with Phase 2 validation';

/** The six v1 protocols. Modbus TCP is Ethernet; Modbus RTU is Serial. */
export const V1_PROTOCOLS: readonly Protocol[] = [
  {
    id: 'ethernet',
    label: 'Ethernet',
    covers: 'EtherNet/IP, Modbus TCP',
    networkFields: [
      { ...number('vlanId', 'VLAN ID', false), ...VLAN_ID_LIMITS, default: 1 },
      text('subnetMask', 'Subnet mask', true, IP_NOTE),
      text('gateway', 'Gateway', false, IP_NOTE),
    ],
    portFields: [text('ipAddress', 'IP address', true, IP_NOTE)],
  },
  {
    id: 'dhPlus',
    label: 'DH+',
    networkFields: [baud(['57.6k', '115.2k', '230.4k'])],
    portFields: [
      text('nodeAddress', 'Node address', true, 'Text, so octal addresses keep their form'),
    ],
  },
  {
    id: 'remoteIo',
    label: 'Remote I/O',
    networkFields: [baud(['57.6k', '115.2k', '230.4k'])],
    // Rack is text, as Remote I/O rack addresses are octal (G1).
    portFields: [text('rack', 'Rack', true), number('group', 'Group', false)],
  },
  {
    id: 'serial',
    label: 'Serial RS-232/485',
    covers: 'Modbus RTU',
    networkFields: [
      baud(['1200', '2400', '4800', '9600', '19200', '38400', '57600', '115200']),
      choice('parity', 'Parity', false, ['None', 'Even', 'Odd'], 'Options: None, Even, Odd'),
      choice('dataBits', 'Data bits', false, ['7', '8'], 'Options: 7, 8'),
      choice('stopBits', 'Stop bits', false, ['1', '2'], 'Options: 1, 2'),
    ],
    portFields: [number('nodeAddress', 'Node address', false)],
  },
  {
    id: 'profibusDp',
    label: 'Profibus DP',
    networkFields: [
      baud(['9.6k', '19.2k', '45.45k', '93.75k', '187.5k', '500k', '1.5M', '3M', '6M', '12M']),
    ],
    portFields: [number('address', 'Address', true, 'Range 0–126 is not checked')],
  },
  {
    id: 'deviceNet',
    label: 'DeviceNet',
    networkFields: [baud(['125k', '250k', '500k'])],
    portFields: [number('macId', 'MAC ID', true, 'Range 0–63 is not checked')],
  },
];

/** The protocols the app ships with. */
export const PROTOCOLS = createProtocolRegistry(V1_PROTOCOLS);
