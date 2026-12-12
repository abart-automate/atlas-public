/**
 * `node scripts/make-database-fixture.ts <output path>`: builds a small project through the real
 * repository (records of most classes, links, a nested Area, a Controller with Cards, a switch
 * link, user attributes, settings, history, an undo and a tombstone; from database v2, media:
 * photos with thumbnails, a video, an audio clip, a caption, a removed item and a deleted record's
 * media) and writes every store as a database fixture for the migration tests. Blobs are written
 * as `{ "$blob": base64, "type": mime }`, which the harness turns back into Blobs. Run it for the current database version, commit
 * the file as `database-v<N>.json`, and never regenerate it after: it stands for real devices.
 *
 * @packageDocumentation
 */
import { writeFileSync } from 'node:fs';
import { CLASSES, MIGRATIONS } from '../src/domain/index.ts';
import 'fake-indexeddb/auto';
import { AtlasDatabase } from '../src/persistence/database.ts';
import type { MediaInput } from '../src/persistence/media-repository.ts';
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
// Media (database v2). Bytes are tiny stand-ins: the fixture is about rows, not pictures.
const file = (bytes: number[], type: string) => new Blob([Uint8Array.from(bytes)], { type });
const added = async (recordId: string, slot: string, input: MediaInput) => {
  const result = await repository.media.add(recordId, slot, input);
  if (!result.ok) throw new Error(`media: ${JSON.stringify(result.errors)}`);
  return result.item;
};
const thumb = file([0xff, 0xd8, 1], 'image/jpeg');
await added(panel, 'doorsClosed', {
  file: file([0xff, 0xd8, 0xff, 0xe1, 1, 2], 'image/jpeg'),
  fileName: 'IMG_0001.JPG',
  thumbnail: thumb,
  width: 4032,
  height: 3024,
  orientation: 6,
  capturedAt: '2026-11-30T09:14:03+01:00',
});
const second = await added(panel, 'doorsClosed', {
  file: file([0xff, 0xd8, 3], 'image/jpeg'),
  fileName: 'IMG_0002.JPG',
  thumbnail: thumb,
});
await repository.media.caption(second.id, 'Left door');
await added(panel, 'otherMedia', {
  file: file([0, 0, 0, 0x18], 'video/quicktime'),
  fileName: 'walkdown.mov',
  thumbnail: thumb,
  width: 1920,
  height: 1080,
  durationSec: 31.5,
});
await added(drive, 'otherMedia', {
  file: file([1, 2, 3], 'audio/mp4'),
  fileName: 'memo.m4a',
  durationSec: 8,
});
const dropped = await added(drive, 'deviceFront', {
  file: file([0xff, 0xd8, 4], 'image/heic'),
  fileName: 'IMG_0003.HEIC',
  thumbnail: thumb,
});
await repository.media.remove(dropped.id);
const spare2 = await save('device', { name: 'Spare 2', area: [line] });
await added(spare2, 'deviceFront', {
  file: file([0xff, 0xd8, 5], 'image/jpeg'),
  fileName: 'IMG_0004.JPG',
  thumbnail: thumb,
});
const gone2 = await repository.delete(spare2);
if (!gone2.ok) throw new Error('delete with media');

/** A row with every Blob in it written as `{ $blob, type }`, for JSON. */
const encoded = async (value: unknown): Promise<unknown> => {
  if (value instanceof Blob) {
    const base64 = Buffer.from(await value.arrayBuffer()).toString('base64');
    return { $blob: base64, type: value.type };
  }
  if (Array.isArray(value)) return Promise.all(value.map(encoded));
  if (typeof value === 'object' && value !== null) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, inner]) => [key, await encoded(inner)] as const),
    );
    return Object.fromEntries(entries);
  }
  return value;
};
const stores: Record<string, unknown> = {};
for (const table of db.tables) stores[table.name] = await encoded(await table.toArray());
writeFileSync(out, JSON.stringify({ version: db.verno, stores }, null, 2) + '\n');
console.log(
  'written',
  Object.fromEntries(Object.entries(stores).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
);
