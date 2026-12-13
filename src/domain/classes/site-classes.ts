/**
 * The site-level classes: Project, Area, Control Panel and Network. Required defaults and media
 * minimums follow the data model's draft table, signed off at gate G1.
 *
 * @packageDocumentation
 */
import type { Part } from '../schema/define-class.ts';
import { mediaMinimums, required } from './class-overrides.ts';
import { defineClass, include, nest, type ClassDefinition } from '../schema/define-class.ts';
import {
  electricalRating,
  identity,
  mediaSet,
  physicalSizing,
  placement,
  productIdentity,
} from '../groups/shared-groups.ts';
import type { ProtocolRegistry } from '../protocols/protocol-registry.ts';
import { PROTOCOLS } from '../protocols/protocols.ts';

/** The units a project starts with: inches. */
const DEFAULT_UNITS = 'in';

/** A site. Units apply to every length in the project. */
export const projectClass: ClassDefinition = defineClass({
  id: 'project',
  label: 'Project',
  version: 1,
  parts: [
    include(identity),
    {
      id: 'units',
      type: 'enum',
      label: 'Units',
      // Inches only (G1). Kept as a hidden field so the ID is in place if other units return.
      options: [{ value: DEFAULT_UNITS, label: 'Inches' }],
      default: DEFAULT_UNITS,
      required: false,
      hidden: true,
    },
    {
      id: 'resolutionCap',
      type: 'number',
      label: 'Photo resolution cap',
      unit: 'px',
      required: false,
      hidden: false,
      help: 'Longest edge of stored photos. Leave empty to keep originals.',
    },
    include(mediaSet([])),
  ],
});

/**
 * The class of a project's own record, whose ID is the project's ID. Persistence lists and creates
 * projects through it, so no other layer names it.
 */
export const PROJECT_CLASS_ID = projectClass.id;

/**
 * The unit lengths take in a project whose record holds `data` (its `units` value, such as `in`),
 * or the field's default when none is stored. Forms show it beside sizes and clearances, so no
 * other layer names the field.
 */
export function projectLengthUnit(data: Readonly<Record<string, unknown>>): string {
  const units = data['units'];
  if (typeof units === 'string' && units !== '') return units;
  return DEFAULT_UNITS;
}

/** A part of a site. Areas nest through the hidden `parentArea`; cycles are warned about. */
export const areaClass: ClassDefinition = defineClass({
  id: 'area',
  label: 'Area',
  version: 1,
  parts: [
    include(identity),
    { id: 'location', type: 'text', label: 'Location', required: false, hidden: false },
    {
      id: 'parentArea',
      type: 'reference',
      label: 'Parent area',
      target: 'area',
      multiple: false,
      required: false,
      hidden: true,
    },
    include(mediaSet(['media'])),
  ],
});

/** A control panel, with its nameplate rating. */
export const panelClass: ClassDefinition = defineClass({
  id: 'panel',
  label: 'Control Panel',
  version: 1,
  parts: [
    include(placement, ['area']),
    include(identity),
    { id: 'location', type: 'text', label: 'Location', required: false, hidden: false },
    nest('nameplate', 'Nameplate', [
      include(electricalRating, ['voltage', 'phase', 'amperage']),
      {
        id: 'largestMotorHp',
        type: 'number',
        label: 'Largest motor',
        unit: 'hp',
        required: false,
        hidden: false,
      },
      {
        id: 'nemaRating',
        type: 'enum',
        label: 'NEMA rating',
        options: ['1', '3', '3R', '3S', '4', '4X', '6', '6P', '12', '12K', '13'].map((type) => ({
          value: `type${type}`,
          label: `Type ${type}`,
        })),
        required: false,
        hidden: false,
      },
      include(productIdentity, ['drawingSet']),
    ]),
    include(physicalSizing({ backpanel: true })),
    include(mediaSet(['doorsClosed', 'doorsOpen', 'nameplatePhoto', 'interior'])),
  ],
  overrides: {
    ...required(
      'area',
      'nameplate.voltage',
      'nameplate.phase',
      'nameplate.amperage',
      'nameplate.nemaRating',
      'size',
    ),
    'nameplate.amperage': {
      label: 'FLA',
      required: true,
      help: 'Full-load amps',
    },
    ...mediaMinimums('doorsClosed', 'doorsOpen', 'nameplatePhoto', 'interior'),
    nameplatePhoto: {
      required: true,
      minCount: 1,
    },
  },
});

/**
 * Builds the Network class from a protocol registry: the protocol pick-list lists every protocol,
 * and each protocol's settings form a group that applies only while it is chosen. Adding a
 * protocol to the registry needs no change here.
 */
export function defineNetworkClass(protocols: ProtocolRegistry): ClassDefinition {
  const settings: Part[] = protocols.all.map((protocol) =>
    nest(protocol.id, protocol.label, protocol.networkFields, {
      required: true,
      when: { path: 'protocol', values: [protocol.id] },
    }),
  );
  return defineClass({
    id: 'network',
    label: 'Network',
    version: 1,
    parts: [
      include(placement, ['area']),
      include(identity),
      {
        id: 'protocol',
        type: 'enum',
        label: 'Protocol',
        options: protocols.all.map((protocol) => ({ value: protocol.id, label: protocol.label })),
        required: true,
        hidden: false,
        fixed: true,
      },
      nest('protocolConfig', 'Protocol settings', settings, { required: true }),
      include(mediaSet([])),
    ],
    overrides: required('area'),
  });
}

/** The Network class for the shipped protocols. */
export const networkClass: ClassDefinition = defineNetworkClass(PROTOCOLS);
