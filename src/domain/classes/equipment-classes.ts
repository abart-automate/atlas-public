/**
 * Power, Safety Circuit and Network Switch. Required defaults and media minimums follow the data
 * model's draft table, to be confirmed at gate G1.
 *
 * @packageDocumentation
 */
import {
  electricalRating,
  identity,
  mediaSet,
  physicalSizing,
  placement,
  productIdentity,
  vlanList,
  wiring,
} from '../groups/shared-groups.ts';
import { defineClass, include, nest, type ClassDefinition } from '../schema/define-class.ts';
import {
  hidden,
  mediaMinimums,
  PART_NUMBER_PHOTO,
  partNumberPhotoOverride,
  required,
} from './class-overrides.ts';

/** A power supply or transformer, with its input and output ratings and wiring. */
export const powerClass: ClassDefinition = defineClass({
  id: 'power',
  label: 'Power',
  version: 1,
  parts: [
    include(placement, ['area', 'panel', 'safetyCircuit']),
    include(identity),
    include(productIdentity),
    nest('input', 'Input', [include(electricalRating), include(wiring)], { required: true }),
    nest('output', 'Output', [include(electricalRating), include(wiring)], { required: true }),
    include(physicalSizing()),
    include(mediaSet([PART_NUMBER_PHOTO, 'deviceFront'])),
  ],
  overrides: {
    ...required(
      'area',
      'panel',
      'manufacturer',
      'partNumber',
      'input.voltage',
      'input.phase',
      'output.voltage',
      'output.amperage',
    ),
    ...hidden('firmware'),
    ...mediaMinimums('deviceFront'),
    ...partNumberPhotoOverride,
  },
});

/** A safety circuit, such as an E-stop loop. */
export const safetyCircuitClass: ClassDefinition = defineClass({
  id: 'safetyCircuit',
  label: 'Safety Circuit',
  version: 1,
  parts: [
    include(placement, ['area', 'panel']),
    include(identity),
    {
      id: 'safetyRating',
      type: 'text',
      label: 'Safety rating',
      required: true,
      hidden: false,
      help: 'For example Cat 3 / PL d, or SIL 2',
      proposed: 'Free text, as ratings combine standards (category, PL, SIL)',
    },
    include(mediaSet([])),
  ],
  overrides: required('area'),
});

/** A managed or unmanaged network switch. */
export const networkSwitchClass: ClassDefinition = defineClass({
  id: 'networkSwitch',
  label: 'Network Switch',
  version: 1,
  parts: [
    include(placement, ['area', 'panel']),
    include(identity),
    include(productIdentity),
    include(vlanList),
    {
      id: 'switchPorts',
      type: 'switchPorts',
      label: 'Switch ports',
      required: true,
      hidden: false,
    },
    {
      id: 'managementPort',
      type: 'ports',
      label: 'Management port',
      maxCount: 1,
      required: false,
      hidden: false,
    },
    include(wiring),
    include(physicalSizing()),
    include(mediaSet([PART_NUMBER_PHOTO, 'deviceFront'])),
  ],
  overrides: {
    ...required('area', 'panel', 'manufacturer', 'partNumber', 'vlanList'),
    ...hidden('firmware'),
    ...mediaMinimums('deviceFront'),
    ...partNumberPhotoOverride,
  },
});
