import { describe, expect, it } from 'vitest';
import { emptyValueOf, isFieldComplete } from '../fields/field-type-registry.ts';
import { createProtocolRegistry } from '../protocols/protocol-registry.ts';
import { V1_PROTOCOLS } from '../protocols/protocols.ts';
import { applicableFields } from '../schema/conditions.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { findField, walkFields } from '../schema/field-tree.ts';
import {
  areaClass,
  defineNetworkClass,
  networkClass,
  panelClass,
  projectClass,
} from './site-classes.ts';

/** Paths of the fields that match `test`. */
function pathsWhere(
  definition: ClassDefinition,
  test: (field: Parameters<Parameters<typeof walkFields>[1]>[1]) => boolean,
): string[] {
  const paths: string[] = [];
  walkFields(definition.fields, (path, field) => {
    if (test(field)) paths.push(path);
  });
  return paths;
}

const requiredPaths = (definition: ClassDefinition) =>
  pathsWhere(definition, (field) => field.required && field.type !== 'mediaSlot');
const mediaMinimums = (definition: ClassDefinition) =>
  Object.fromEntries(
    pathsWhere(definition, (field) => field.type === 'mediaSlot' && field.required).map((path) => [
      path,
      findField(definition.fields, path)?.minCount,
    ]),
  );

describe('Project', () => {
  it('has units defaulting to inches and an optional resolution cap', () => {
    const units = findField(projectClass.fields, 'units');
    expect(units && emptyValueOf(units)).toBe('in');
    expect(findField(projectClass.fields, 'resolutionCap')).toMatchObject({
      required: false,
      unit: 'px',
    });
    expect(requiredPaths(projectClass)).toEqual(['name']);
  });
});

describe('Area', () => {
  it('requires a name and links its parent through a hidden field', () => {
    expect(requiredPaths(areaClass)).toEqual(['name']);
    expect(findField(areaClass.fields, 'parentArea')).toMatchObject({
      hidden: true,
      target: 'area',
    });
    expect(mediaMinimums(areaClass)).toEqual({});
  });
});

describe('Control Panel', () => {
  it('requires the data model defaults', () => {
    expect(requiredPaths(panelClass)).toEqual([
      'area',
      'name',
      'nameplate',
      'nameplate.voltage',
      'nameplate.phase',
      'nameplate.amperage',
      'nameplate.nemaRating',
      'size',
    ]);
  });

  it('needs one photo in each named slot', () => {
    expect(mediaMinimums(panelClass)).toEqual({
      doorsClosed: 1,
      doorsOpen: 1,
      nameplatePhoto: 1,
      interior: 1,
    });
  });

  it('labels the nameplate amperage FLA and adds the back panel', () => {
    expect(findField(panelClass.fields, 'nameplate.amperage')?.label).toBe('FLA');
    expect(findField(panelClass.fields, 'nameplate.drawingSet')).toBeDefined();
    expect(findField(panelClass.fields, 'backpanel')).toBeDefined();
    expect(panelClass.groups).toMatchObject({ electricalRating: 1, physicalSizing: 1 });
  });
});

describe('Network', () => {
  it('lists every protocol and requires area, name and protocol', () => {
    const protocol = findField(networkClass.fields, 'protocol');
    expect(protocol?.type === 'enum' && protocol.options.map((option) => option.value)).toEqual(
      V1_PROTOCOLS.map((p) => p.id),
    );
    expect(requiredPaths(networkClass).slice(0, 4)).toEqual([
      'area',
      'name',
      'protocol',
      'protocolConfig',
    ]);
  });

  it("applies only the chosen protocol's settings, with its * fields required", () => {
    const applied = applicableFields(networkClass.fields, { protocol: 'ethernet' });
    const config = applied.find((field) => field.id === 'protocolConfig');
    expect(config?.type === 'group' && config.fields.map((field) => field.id)).toEqual([
      'ethernet',
    ]);
    expect(requiredPaths({ ...networkClass, fields: applied })).toContain(
      'protocolConfig.ethernet.subnetMask',
    );
  });

  it('judges the chosen settings complete by their required fields', () => {
    const ethernet = findField(networkClass.fields, 'protocolConfig.ethernet');
    expect(ethernet && isFieldComplete(ethernet, { subnetMask: '255.255.255.0' })).toBe(true);
    expect(ethernet && isFieldComplete(ethernet, { gateway: '10.0.0.1' })).toBe(false);
  });

  it('takes a new protocol from the registry with no change to the class', () => {
    const registry = createProtocolRegistry([
      ...V1_PROTOCOLS,
      {
        id: 'canOpen',
        label: 'CANopen',
        networkFields: [
          { id: 'bitRate', type: 'number', label: 'Bit rate', required: true, hidden: false },
        ],
        portFields: [],
      },
    ]);
    const network = defineNetworkClass(registry);
    expect(findField(network.fields, 'protocolConfig.canOpen.bitRate')).toMatchObject({
      required: true,
    });
  });
});

describe('site classes', () => {
  it.each([projectClass, areaClass, panelClass, networkClass])(
    '$label has other media',
    (definition) => {
      expect(findField(definition.fields, 'otherMedia')).toMatchObject({
        type: 'mediaSlot',
        required: false,
      });
    },
  );
});
