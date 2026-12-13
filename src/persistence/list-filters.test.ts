import { describe, expect, it } from 'vitest';
import { site } from './__fixtures__/site-records.ts';

describe('filteredSummaries', () => {
  it('keeps every record of the class, in natural order, with no filters', async () => {
    const s = await site();
    const rows = await s.repository.filteredSummaries('p1', 'device', []);
    expect(rows.map((r) => r.name)).toEqual(['Pump', 'VFD-1']);
  });

  it('keeps records linking to every chosen record, a child counting for its parent', async () => {
    const s = await site();
    const names = async (classId: string, ...ids: string[]) =>
      (
        await s.repository.filteredSummaries(
          'p1',
          classId,
          ids.map((recordId) => ({ kind: 'linked', recordId })),
        )
      ).map((r) => r.name);
    expect(await names('device', s.area)).toEqual(['VFD-1']);
    expect(await names('device', s.annex)).toEqual(['Pump']);
    expect(await names('device', s.area, s.power, s.safety, s.dh2)).toEqual(['VFD-1']);
    expect(await names('device', s.annex, s.power)).toEqual([]);
    expect(await names('controller', s.dh)).toEqual(['Rack']);
    expect(await names('controller', s.dh2)).toEqual([]);
    expect(await names('power', s.safety)).toEqual(['PS-1']);
  });

  it('keeps records whose field holds the chosen value', async () => {
    const s = await site();
    await s.repository.settings.saveUserAttribute('device', {
      id: 'critical',
      label: 'Critical',
      type: 'boolean',
    });
    await s.repository.edit(s.pump, 'userData.critical', true);
    const critical = await s.repository.filteredSummaries('p1', 'device', [
      { kind: 'value', path: 'userData.critical', value: true },
    ]);
    expect(critical.map((r) => r.name)).toEqual(['Pump']);
    const both = await s.repository.filteredSummaries('p1', 'device', [
      { kind: 'linked', recordId: s.area },
      { kind: 'value', path: 'userData.critical', value: true },
    ]);
    expect(both).toEqual([]);
  });
});
