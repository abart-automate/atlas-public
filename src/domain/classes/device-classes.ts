/**
 * Device, Controller (a PLC rack) and Card (only inside a Controller). Required defaults and media
 * minimums follow the data model's draft table, to be confirmed at gate G1.
 *
 * @packageDocumentation
 */
import type { FieldCondition } from '../fields/field-definition.ts';
import {
  identity,
  mediaSet,
  parameters,
  physicalSizing,
  placement,
  ports,
  productIdentity,
  wiring,
} from '../groups/shared-groups.ts';
import { defineClass, include, type ClassDefinition } from '../schema/define-class.ts';
import {
  hidden,
  mediaMinimums,
  PART_NUMBER_PHOTO,
  partNumberPhotoOverride,
  required,
} from './class-overrides.ts';

/**
 * Field equipment: a drive, sensor, HMI and so on. Power and Safety Circuit are stored as lists;
 * the UI allows one by default and a user setting enables several.
 */
export const deviceClass: ClassDefinition = defineClass({
  id: 'device',
  label: 'Device',
  version: 1,
  parts: [
    include(placement, ['area', 'panel', 'safetyCircuit', 'power']),
    include(identity),
    include(productIdentity),
    include(ports),
    include(wiring),
    include(parameters),
    include(physicalSizing()),
    include(mediaSet([PART_NUMBER_PHOTO, 'deviceFront'])),
  ],
  overrides: {
    ...required('area', 'panel', 'manufacturer', 'partNumber'),
    power: { required: true, multiple: true },
    safetyCircuit: { multiple: true },
    ...hidden('firmware'),
    ...mediaMinimums('deviceFront'),
    ...partNumberPhotoOverride,
  },
});

/** A PLC rack. Firmware, ports and wiring belong to its Cards. */
export const controllerClass: ClassDefinition = defineClass({
  id: 'controller',
  label: 'Controller',
  version: 1,
  parts: [
    include(placement, ['area', 'panel', 'power']),
    include(identity),
    include(productIdentity),
    {
      id: 'cards',
      type: 'children',
      label: 'Cards',
      childClass: 'card',
      required: true,
      hidden: false,
    },
    include(physicalSizing()),
    include(mediaSet([PART_NUMBER_PHOTO, 'deviceFront'])),
  ],
  overrides: {
    ...required('area', 'panel', 'manufacturer', 'partNumber'),
    ...hidden('firmware', 'drawingSet'),
    ...mediaMinimums('deviceFront'),
  },
});

/** Applies to controller and network cards. */
const PORTED: FieldCondition = { path: 'type', values: ['controller', 'network'] };

/** Applies to IO cards. */
const IO: FieldCondition = { path: 'type', values: ['io'] };

/** A card in a Controller: a controller (CPU), network or IO card. */
export const cardClass: ClassDefinition = defineClass({
  id: 'card',
  label: 'Card',
  version: 1,
  parts: [
    {
      id: 'type',
      type: 'enum',
      label: 'Card type',
      options: [
        { value: 'controller', label: 'Controller' },
        { value: 'network', label: 'Network' },
        { value: 'io', label: 'IO' },
      ],
      required: true,
      hidden: false,
    },
    include(identity, ['name']),
    include(productIdentity),
    include(ports, undefined, PORTED),
    {
      id: 'ioType',
      type: 'enum',
      label: 'IO type',
      options: [
        { value: 'digital', label: 'Digital' },
        { value: 'analog', label: 'Analog' },
        { value: 'specialty', label: 'Specialty' },
      ],
      required: true,
      hidden: false,
      when: IO,
    },
    include(wiring, undefined, IO),
    include(mediaSet(['cardFront'])),
  ],
  overrides: {
    ...required('manufacturer', 'partNumber', 'firmware', 'ports'),
    ...hidden('drawingSet'),
    ...mediaMinimums('cardFront'),
  },
});
