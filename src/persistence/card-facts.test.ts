import { describe, expect, it } from 'vitest';
import { site } from './__fixtures__/site-records.ts';

describe('cardFacts', () => {
  it('give each card its places, counts, linked names and contents', async () => {
    const s = await site();
    const rows = await s.repository.summariesOf([
      s.area,
      s.panel,
      s.bare,
      s.dh,
      s.safety,
      s.power,
      s.device,
      s.rack,
    ]);
    const facts = await s.repository.cardFacts(rows);

    expect(facts.get(s.area)).toEqual({
      counts: {
        panel: 1,
        power: 1,
        safetyCircuit: 1,
        network: 2,
        device: 1,
        networkSwitch: 0,
        controller: 1,
      },
      linked: [],
    });
    const panel = facts.get(s.panel);
    expect(panel?.areaName).toBe('Line 1');
    expect(panel?.counts).toEqual({
      power: 1,
      safetyCircuit: 1,
      device: 1,
      networkSwitch: 0,
      controller: 1,
    });
    expect(panel?.contents?.total).toBeGreaterThan(0);
    expect(facts.get(s.bare)).toEqual({
      counts: { power: 0, safetyCircuit: 0, device: 0, networkSwitch: 0, controller: 0 },
      linked: [],
      contents: { done: 0, total: 0 },
    });
    // The Controller links through both its Cards, and counts once.
    expect(facts.get(s.dh)?.counts).toEqual({ device: 1, networkSwitch: 0, controller: 1 });
    expect(facts.get(s.power)).toEqual({
      areaName: 'Line 1',
      panelName: 'MCC-1',
      counts: { device: 1, controller: 1 },
      linked: [],
    });
    expect(facts.get(s.safety)?.counts).toEqual({ power: 1, device: 1 });
    expect(facts.get(s.device)?.linked).toEqual(['DH-0', 'DH-1']);
    expect(facts.get(s.rack)?.linked).toEqual(['DH-1']);
    expect(facts.get(s.rack)?.counts).toEqual({});
  });

  it('read nothing for an empty page, and ignore deleted records that linked', async () => {
    const s = await site();
    expect((await s.repository.cardFacts([])).size).toBe(0);
    const deleted = await s.repository.delete(s.device, { withChildren: true });
    expect(deleted.ok).toBe(true);
    const [power] = await s.repository.summariesOf([s.power]);
    if (power === undefined) throw new Error('no summary');
    expect((await s.repository.cardFacts([power])).get(s.power)?.counts).toEqual({
      device: 0,
      controller: 1,
    });
  });
});
