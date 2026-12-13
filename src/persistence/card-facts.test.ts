import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import { RecordRepository } from './record-repository.ts';

const port = (id: string, networkId: string) => ({
  id,
  number: id,
  networkId,
  params: { nodeAddress: id },
});

/** A site: an Area with a Panel, a Power supply, a Safety Circuit, two Networks and equipment. */
async function site() {
  const repository = new RecordRepository({
    db: testDatabase(),
    session: testSession(),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  const save = async (classId: string, data: Record<string, unknown>) => {
    const draft = repository.newDraft('p1', classId);
    const result = await repository.save({ ...draft, data: { ...draft.data, ...data } });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return draft.id;
  };
  const area = await save('area', { name: 'Line 1', description: 'North end' });
  const panel = await save('panel', { name: 'MCC-1', area: [area] });
  const bare = await save('panel', { name: 'Spare' });
  const dh = await save('network', {
    name: 'DH-1',
    area: [area],
    protocol: 'dhPlus',
    protocolConfig: { dhPlus: { baud: '57.6k' } },
  });
  const dh2 = await save('network', {
    name: 'DH-0',
    area: [area],
    protocol: 'dhPlus',
    protocolConfig: { dhPlus: { baud: '57.6k' } },
  });
  const safety = await save('safetyCircuit', { name: 'E-stop', area: [area], panel: [panel] });
  const power = await save('power', {
    name: 'PS-1',
    area: [area],
    panel: [panel],
    safetyCircuit: [safety],
  });
  const device = await save('device', {
    name: 'VFD-1',
    area: [area],
    panel: [panel],
    power: [power],
    safetyCircuit: [safety],
    ports: [port('1', dh), port('2', dh), port('3', dh2)],
  });
  const rack = await save('controller', {
    name: 'Rack',
    area: [area],
    panel: [panel],
    power: [power],
  });
  const cardDraft = repository.newDraft('p1', 'card');
  for (const n of ['1', '2']) {
    const draft = n === '1' ? cardDraft : repository.newDraft('p1', 'card');
    const saved = await repository.saveChild(
      {
        ...draft,
        data: { ...draft.data, name: `Slot ${n}`, type: 'network', ports: [port(n, dh)] },
      },
      { recordId: rack, path: 'cards' },
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
  }
  return { repository, area, panel, bare, dh, safety, power, device, rack };
}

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
