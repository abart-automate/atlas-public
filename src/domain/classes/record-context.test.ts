import { describe, expect, it } from 'vitest';
import { PROTOCOLS } from '../protocols/protocols.ts';
import { validateRecord, type LinkedRecord } from '../validation/validate-record.ts';
import { areaClass } from './site-classes.ts';
import { deviceClass } from './device-classes.ts';
import { networkVlanId, recordValidationContext } from './record-context.ts';

const records: Readonly<Record<string, LinkedRecord>> = {
  a1: { classId: 'area', data: { name: 'Line 1', parentArea: ['a2'] } },
  a2: { classId: 'area', data: { name: 'Plant', parentArea: ['a1'] } },
  eth: { classId: 'network', data: { protocol: 'ethernet' } },
  rio: { classId: 'network', data: { protocol: 'remoteIo' } },
  fresh: { classId: 'network', data: {} },
};
const context = recordValidationContext(PROTOCOLS, (id) => records[id]);

describe('recordValidationContext', () => {
  it("checks each port's parameters against its network's protocol", () => {
    let count = 0;
    const port = (networkId: string, params: Record<string, unknown>) => ({
      id: `port${String((count += 1))}`,
      number: '1',
      networkId,
      params,
    });
    const data = {
      ports: [
        port('eth', { ipAddress: '10.0.0.5' }),
        port('rio', { rack: '02' }),
        port('eth', { rack: '02' }),
        port('fresh', { anything: 'goes' }),
        port('a1', { anything: 'goes' }),
        port('gone', { anything: 'goes' }),
      ],
    };
    expect(
      validateRecord(deviceClass, { id: 'd1', data }, context).errors.map((issue) => issue.path),
    ).toEqual(['ports.2.params']);
  });

  it('warns about an Area cycle', () => {
    expect(
      validateRecord(areaClass, { id: 'a3', data: { parentArea: ['a1'] } }, context).warnings,
    ).toEqual([]);
    expect(
      validateRecord(areaClass, { id: 'a1', data: { parentArea: ['a2'] } }, context).warnings,
    ).toEqual([{ path: 'parentArea', message: 'Links form a cycle back to this record' }]);
  });
});

describe('networkVlanId', () => {
  const ethernet = (vlanId: unknown) => ({
    classId: 'network',
    data: { protocol: 'ethernet', protocolConfig: { ethernet: { vlanId } } },
  });

  it("reads the VLAN of a Network's chosen protocol", () => {
    expect(networkVlanId(ethernet({ value: 20 }))).toBe(20);
  });

  it('is undefined for no VLAN, a protocol without one, or a record that is not a Network', () => {
    expect(networkVlanId(ethernet(undefined))).toBeUndefined();
    expect(networkVlanId(ethernet({ value: '20' }))).toBeUndefined();
    expect(networkVlanId(records['rio'] as LinkedRecord)).toBeUndefined();
    expect(networkVlanId(records['fresh'] as LinkedRecord)).toBeUndefined();
    expect(networkVlanId({ classId: 'area', data: ethernet({ value: 20 }).data })).toBeUndefined();
  });
});
