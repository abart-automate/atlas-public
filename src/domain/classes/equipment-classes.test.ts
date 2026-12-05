import { describe, expect, it } from 'vitest';
import { mediaMinimums, requiredPaths } from '../__fixtures__/class-inspection.ts';
import { valueSchemaOf } from '../fields/field-type-registry.ts';
import { findField } from '../schema/field-tree.ts';
import { networkSwitchClass, powerClass, safetyCircuitClass } from './equipment-classes.ts';

describe('Power', () => {
  it('requires the data model defaults', () => {
    expect(requiredPaths(powerClass)).toEqual([
      'area',
      'panel',
      'name',
      'manufacturer',
      'partNumber',
      'input',
      'input.voltage',
      'input.phase',
      'output',
      'output.voltage',
      'output.amperage',
    ]);
    expect(mediaMinimums(powerClass)).toEqual({ partNumberPhoto: 1, deviceFront: 1 });
  });

  it('has wired input and output ratings, and hides firmware', () => {
    expect(findField(powerClass.fields, 'input.wiring')?.type).toBe('table');
    expect(findField(powerClass.fields, 'output.circuitProtection')?.type).toBe('enum');
    expect(findField(powerClass.fields, 'firmware')?.hidden).toBe(true);
    expect(findField(powerClass.fields, 'safetyCircuit')).toBeDefined();
    expect(findField(powerClass.fields, 'power')).toBeUndefined();
  });
});

describe('Safety Circuit', () => {
  it('requires area, name and safety rating, with other media only', () => {
    expect(requiredPaths(safetyCircuitClass)).toEqual(['area', 'name', 'safetyRating']);
    expect(mediaMinimums(safetyCircuitClass)).toEqual({});
    expect(findField(safetyCircuitClass.fields, 'otherMedia')).toBeDefined();
  });
});

describe('Network Switch', () => {
  it('requires the data model defaults, with at least one VLAN and switch port', () => {
    expect(requiredPaths(networkSwitchClass)).toEqual([
      'area',
      'panel',
      'name',
      'manufacturer',
      'partNumber',
      'vlanList',
      'switchPorts',
    ]);
    expect(mediaMinimums(networkSwitchClass)).toEqual({ partNumberPhoto: 1, deviceFront: 1 });
    expect(findField(networkSwitchClass.fields, 'firmware')?.hidden).toBe(true);
  });

  it('has at most one optional management port', () => {
    const management = findField(networkSwitchClass.fields, 'managementPort');
    expect(management).toMatchObject({ type: 'ports', required: false, maxCount: 1 });
    const port = (id: string) => ({ id, number: 'MGMT', networkId: 'n1', params: {} });
    expect(management && valueSchemaOf(management).safeParse([port('m1')]).success).toBe(true);
    expect(
      management && valueSchemaOf(management).safeParse([port('m1'), port('m2')]).success,
    ).toBe(false);
  });

  it('stores each switch link once, on the switch port', () => {
    const switchPorts = findField(networkSwitchClass.fields, 'switchPorts');
    const row = { id: 's1', number: '1', vlanId: 10, link: { recordId: 'd1', portId: 'p1' } };
    expect(switchPorts && valueSchemaOf(switchPorts).safeParse([row]).success).toBe(true);
  });
});
