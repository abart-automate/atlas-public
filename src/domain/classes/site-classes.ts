/**
 * The site-level classes: Project, Area, Control Panel and Network. Required defaults and media
 * minimums follow the data model's draft table, to be confirmed at gate G1.
 *
 * @packageDocumentation
 */
import type { FieldOverride, Part } from '../schema/define-class.ts';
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

/** Overrides that make each path required. */
function required(...paths: readonly string[]): Record<string, FieldOverride> {
  return Object.fromEntries(paths.map((path) => [path, { required: true }]));
}

/** Overrides that require at least one item in each media slot. */
function mediaMinimums(...slots: readonly string[]): Record<string, FieldOverride> {
  return Object.fromEntries(slots.map((slot) => [slot, { required: true, minCount: 1 }]));
}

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
      options: [
        { value: 'in', label: 'Inches' },
        { value: 'mm', label: 'Millimetres' },
      ],
      default: 'in',
      required: false,
      hidden: false,
    },
    {
      id: 'resolutionCap',
      type: 'number',
      label: 'Photo resolution cap',
      unit: 'px',
      required: false,
      hidden: false,
      help: 'Longest edge of stored photos. Leave empty to keep originals.',
      proposed: 'Cap is the longest edge in pixels',
    },
    include(mediaSet([])),
  ],
});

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
    nest(
      'nameplate',
      'Nameplate',
      [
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
          options: ['1', '3R', '4', '4X', '12', '13'].map((type) => ({
            value: `type${type}`,
            label: `Type ${type}`,
          })),
          required: false,
          hidden: false,
          proposed: 'Options: NEMA Type 1, 3R, 4, 4X, 12, 13',
        },
        include(productIdentity, ['drawingSet']),
      ],
      { required: true },
    ),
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
      proposed:
        "Path nameplate.amperage (the shared field, labelled FLA) for the data model's nameplate.fla",
    },
    ...mediaMinimums('doorsClosed', 'doorsOpen', 'nameplatePhoto', 'interior'),
    nameplatePhoto: {
      required: true,
      minCount: 1,
      proposed:
        'ID nameplatePhoto, as the data model names both this slot and the group "nameplate"',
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
      },
      nest('protocolConfig', 'Protocol settings', settings, { required: true }),
      include(mediaSet([])),
    ],
    overrides: required('area'),
  });
}

/** The Network class for the shipped protocols. */
export const networkClass: ClassDefinition = defineNetworkClass(PROTOCOLS);
