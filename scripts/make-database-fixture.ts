/**
 * `node scripts/make-database-fixture.ts <output path>`: builds a small project through the real
 * repository (records of most classes, links, a nested Area, a Controller with Cards, a switch
 * link, user attributes, settings, history, an undo and a tombstone) and writes every store as
 * a database fixture for the migration tests. Run it for the current database version, commit
 * the file as `database-v<N>.json`, and never regenerate it after: it stands for real devices.
 *
 * @packageDocumentation
 */
import { writeFileSync } from 'node:fs';
import { CLASSES, MIGRATIONS } from '../src/domain/index.ts';
import 'fake-indexeddb/auto';
import { AtlasDatabase } from '../src/persistence/database.ts';
import { RecordRepository } from '../src/persistence/record-repository.ts';

const out = process.argv[2];
if (out === undefined) throw new Error('output path');
// fake-indexeddb/auto puts an in-memory IndexedDB on globalThis, which Dexie uses.
const db = new AtlasDatabase('fixture');
let n = 0;
const repository = new RecordRepository({
  db,
  session: {
    deviceId: 'fixture-device',
    userName: 'Fixture Tech',
    now: () => `2026-12-01T08:${String(n).padStart(2, '0')}:00.000Z`,
    newId: () => `0193a000-0000-7000-8000-${String(++n).padStart(12, '0')}`,
  },
  classes: CLASSES,
  migrations: MIGRATIONS,
});
const save = async (classId: string, data: Record<string, unknown>, userData = {}) => {
  const draft = repository.newDraft('fixture-project', classId);
  const result = await repository.save({ ...draft, data: { ...draft.data, ...data }, userData });
  if (!result.ok) throw new Error(`${classId}: ${JSON.stringify(result.errors)}`);
  return draft.id;
};
await repository.settings.saveUserAttribute('device', {
  id: 'assetTag',
  type: 'text',
  label: 'Asset tag',
});
await repository.settings.setListColumns('device', ['area', 'manufacturer']);
await repository.settings.setOverride('panel', 'location', { required: true });
const plant = await save('area', { name: 'Plant' });
const line = await save('area', { name: 'Line 1', parentArea: [plant] });
const panel = await save('panel', { name: 'MCC-1', area: [line] });
const lan = await save('network', {
  name: 'Plant LAN',
  area: [plant],
  protocol: 'ethernet',
  protocolConfig: {
    ethernet: { vlanId: { value: 10 }, subnetMask: '255.255.255.0', gateway: '192.168.10.1' },
  },
});
const dh = await save('network', {
  name: 'DH+ 1',
  area: [line],
  protocol: 'dhPlus',
  protocolConfig: { dhPlus: { baud: '57.6k' } },
});
const drive = await save(
  'device',
  {
    name: 'VFD-101',
    area: [line],
    panel: [panel],
    ports: [{ id: 'p-e1', number: '1', networkId: lan, params: { ipAddress: '192.168.10.21' } }],
  },
  { assetTag: 'A-0001' },
);
const card = await save('card', {
  name: 'ENBT',
  type: 'network',
  ports: [{ id: 'p-c1', number: '1', networkId: lan, params: { ipAddress: '192.168.10.30' } }],
});
const io = await save('card', { name: 'IB16', type: 'io', ioType: 'digital' });
await save('controller', {
  name: 'PLC-1',
  area: [line],
  panel: [panel],
  cards: [card, io],
});
await save('networkSwitch', {
  name: 'SW-1',
  area: [line],
  panel: [panel],
  switchPorts: [
    { id: 'sp-1', number: '1', vlanId: 10, link: { recordId: drive, portId: 'p-e1' } },
    { id: 'sp-2', number: '2', vlanId: 10, link: { recordId: card, portId: 'p-c1' } },
  ],
});
const node = await save('device', {
  name: 'HMI-1',
  area: [line],
  ports: [{ id: 'p-d1', number: '1', networkId: dh, params: { nodeAddress: '07' } }],
});
await repository.edit(drive, 'manufacturer', 'Acme');
await repository.edit(node, 'name', 'HMI-01');
await repository.undo('fixture-project');
const spare = await save('device', { name: 'Spare', area: [line] });
const gone = await repository.delete(spare);
if (!gone.ok) throw new Error('delete');
const stores: Record<string, unknown[]> = {};
for (const table of db.tables) stores[table.name] = await table.toArray();
writeFileSync(out, JSON.stringify({ version: db.verno, stores }, null, 2) + '\n');
console.log('written', Object.fromEntries(Object.entries(stores).map(([k, v]) => [k, v.length])));
