/**
 * A small site for list tests: an Area with a Panel, a Power supply, a Safety Circuit, two DH+
 * Networks, a Device on both Networks and a Controller on one through its two Cards; and a
 * second Area, Annex, with a Device of its own.
 *
 * @packageDocumentation
 */
import { CLASSES, MIGRATIONS } from '../../domain/index.ts';
import { RecordRepository } from '../record-repository.ts';
import { testDatabase, testSession } from './test-database.ts';

const port = (id: string, networkId: string) => ({
  id,
  number: id,
  networkId,
  params: { nodeAddress: id },
});

/** The site, in project p1: an Area with a Panel, a Power supply, a Safety Circuit, two Networks and equipment. */
export async function site() {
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
  const annex = await save('area', { name: 'Annex' });
  const pump = await save('device', { name: 'Pump', area: [annex] });
  return { repository, save, area, annex, panel, bare, dh, dh2, safety, power, device, pump, rack };
}
