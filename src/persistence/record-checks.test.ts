import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import { RecordRepository } from './record-repository.ts';

const ethernetConfig = (gateway: string) => ({
  ethernet: { vlanId: { value: 1 }, subnetMask: '255.255.255.0', gateway },
});

function project() {
  const db = testDatabase();
  const repository = new RecordRepository({
    db,
    session: testSession(),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  const save = async (classId: string, data: Record<string, unknown>) => {
    const draft = repository.newDraft('p1', classId);
    const result = await repository.save({ ...draft, data });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return draft.id;
  };
  return { db, repository, save };
}

const messages = (issues: readonly { path: string; message: string }[]) =>
  issues.map((issue) => `${issue.path}: ${issue.message}`);

describe('link checks against stored records', () => {
  it('warn of an Area cycle through stored Areas', async () => {
    const { repository, save } = project();
    const top = await save('area', { name: 'Plant' });
    const line = await save('area', { name: 'Line', parentArea: [top] });
    const cell = await save('area', { name: 'Cell', parentArea: [line] });
    const result = await repository.edit(top, 'parentArea', [cell]);
    expect(result.ok && messages(result.warnings)).toEqual([
      'parentArea: Links form a cycle back to this record',
    ]);
    // The other Areas in the cycle show it when checked.
    expect(messages((await repository.check(line)).warnings)).toEqual([
      'parentArea: Links form a cycle back to this record',
    ]);
  });

  it('warn of a Panel outside the chosen Area, and of a missing or deleted target', async () => {
    const { repository, save } = project();
    const a1 = await save('area', { name: 'A1' });
    const a2 = await save('area', { name: 'A2' });
    const panel = await save('panel', { name: 'P', area: [a2] });
    const gone = await save('area', { name: 'Gone' });
    await repository.delete(gone);
    const draft = repository.newDraft('p1', 'device');
    const saved = await repository.save({
      ...draft,
      data: { name: 'D', area: [a1], panel: [panel], safetyCircuit: ['nowhere'] },
    });
    expect(saved.ok && messages(saved.warnings)).toEqual([
      'panel: Not in the chosen area',
      'safetyCircuit: Linked record nowhere was not found',
    ]);
    const moved = await repository.edit(draft.id, 'area', [gone]);
    expect(moved.ok && messages(moved.warnings)).toContain(
      `area: Linked record ${gone} was not found`,
    );
  });

  it('refuse a link to a record of the wrong class, and port parameters the protocol lacks', async () => {
    const { repository, save } = project();
    const network = await save('network', {
      name: 'LAN',
      protocol: 'ethernet',
      protocolConfig: ethernetConfig('192.168.1.1'),
    });
    const device = await save('device', { name: 'D' });
    const wrong = await repository.edit(device, 'area', [network]);
    expect(!wrong.ok && messages(wrong.errors)).toEqual(['area: Links to a network, not a area']);

    const ports = await repository.edit(device, 'ports', [
      { id: 'e1', number: '1', networkId: network, params: { nodeAddress: '7' } },
    ]);
    expect(ports.ok).toBe(false);
  });
});

describe('fixed fields', () => {
  it("keep a Network's protocol once set, but let one be chosen later", async () => {
    const { repository, save } = project();
    const lan = await save('network', { name: 'LAN', protocol: 'ethernet' });
    const changed = await repository.edit(lan, 'protocol', 'dhPlus');
    expect(!changed.ok && messages(changed.errors)).toEqual([
      'protocol: Cannot be changed once set',
    ]);
    const cleared = await repository.edit(lan, 'protocol', undefined);
    expect(cleared.ok).toBe(false);
    expect((await repository.get(lan))?.data['protocol']).toBe('ethernet');

    const later = await save('network', { name: 'Later' });
    expect((await repository.edit(later, 'protocol', 'dhPlus')).ok).toBe(true);
  });
});

describe('warnings on demand', () => {
  it("are fresh after a Network's gateway or a Panel's Area changes", async () => {
    const { repository, save } = project();
    const lan = await save('network', {
      name: 'LAN',
      protocol: 'ethernet',
      protocolConfig: ethernetConfig('192.168.1.1'),
    });
    const a1 = await save('area', { name: 'A1' });
    const a2 = await save('area', { name: 'A2' });
    const panel = await save('panel', { name: 'P', area: [a1] });
    const device = await save('device', {
      name: 'Drive',
      area: [a1],
      panel: [panel],
      ports: [{ id: 'e1', number: '1', networkId: lan, params: { ipAddress: '192.168.1.20' } }],
    });
    expect(await repository.check(device)).toEqual({ errors: [], warnings: [] });

    await repository.edit(lan, 'protocolConfig.ethernet.gateway', '10.0.0.1');
    await repository.edit(panel, 'area', [a2]);
    expect(messages((await repository.check(device)).warnings)).toEqual([
      'panel: Not in the chosen area',
      "ports.0.params.ipAddress: Outside the network's subnet 10.0.0.0/24",
    ]);
  });

  it('list every record with an issue, including one that cannot be read', async () => {
    const { db, repository, save } = project();
    const top = await save('area', { name: 'Top' });
    const loop = await save('area', { name: 'Loop', parentArea: [top] });
    await repository.edit(top, 'parentArea', [loop]);
    await save('area', { name: 'Fine' });
    const deleted = await save('device', { name: 'Old', area: ['nowhere'] });
    await repository.delete(deleted);
    await db.records.add({
      ...(await repository.get(top))!, // eslint-disable-line @typescript-eslint/no-non-null-assertion -- saved above
      id: 'future',
      schemaVersion: 9,
    });

    const issues = await repository.projectIssues('p1');
    expect(issues.map((i) => [i.recordId, i.name, i.errors.length, i.warnings.length])).toEqual([
      ['future', '', 1, 0],
      [top, 'Top', 0, 1],
      [loop, 'Loop', 0, 1],
    ]);
    expect(await repository.projectIssues('p2')).toEqual([]);
  });

  it('give a deleted record none, and refuse a missing one', async () => {
    const { repository, save } = project();
    const device = await save('device', { name: 'D', area: ['nowhere'] });
    expect((await repository.check(device)).warnings).toHaveLength(1);
    await repository.delete(device);
    expect(await repository.check(device)).toEqual({ errors: [], warnings: [] });
    await expect(repository.check('none')).rejects.toThrow('No record none');
  });
});
