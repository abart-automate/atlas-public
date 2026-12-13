/**
 * The small project every frozen fixture is built from, through the real repository: records of
 * most classes, links, a nested Area, a Controller with Cards, a switch link, user attributes,
 * settings, history, an undo and a tombstone, and media (photos with thumbnails, a video, an audio
 * clip, a caption, a removed item and a deleted record's media). IDs and times are fixed, so the
 * same steps give the same rows. Used by `make-database-fixture.ts` and `make-export-fixture.ts`.
 *
 * @packageDocumentation
 */
import { CLASSES, MIGRATIONS } from '../src/domain/index.ts';
import type { AtlasDatabase } from '../src/persistence/database.ts';
import type { MediaInput } from '../src/persistence/media-repository.ts';
import { RecordRepository } from '../src/persistence/record-repository.ts';

/** The project ID of the fixture project. */
export const FIXTURE_PROJECT = 'fixture-project';

/** The fixture project as built: the repository it was written through, and some record IDs. */
export interface FixtureProject {
  readonly repository: RecordRepository;
  /** Saves a record of the project (for what a script adds after the shared steps). */
  readonly save: (
    classId: string,
    data: Record<string, unknown>,
    userData?: Record<string, unknown>,
  ) => Promise<string>;
  readonly ids: { readonly plant: string; readonly line: string; readonly panel: string };
}

/** Writes the fixture project into `db` (expected empty). */
export async function buildFixtureProject(db: AtlasDatabase): Promise<FixtureProject> {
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
    const draft = repository.newDraft(FIXTURE_PROJECT, classId);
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
  await repository.undo(FIXTURE_PROJECT);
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
  return { repository, save, ids: { plant, line, panel } };
}
