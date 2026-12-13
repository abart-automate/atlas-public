import { describe, expect, it } from 'vitest';
import { CLASSES, MIGRATIONS } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import { RecordRepository } from './record-repository.ts';

const port = (id: string, networkId: string, ipAddress: string) => ({
  id,
  number: id,
  networkId,
  params: { ipAddress },
});

/** A repository with an Ethernet Network `n1` (192.168.1.0/24) and a DH+ Network `n2`. */
async function withNetworks() {
  const repository = new RecordRepository({
    db: testDatabase(),
    session: testSession(),
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
  const save = async (classId: string, data: Record<string, unknown>) => {
    const draft = repository.newDraft('p1', classId);
    const result = await repository.save({ ...draft, data });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return { id: draft.id, warnings: result.warnings };
  };
  const { id: lan } = await save('network', {
    name: 'Plant',
    protocol: 'ethernet',
    protocolConfig: {
      ethernet: { vlanId: { value: 1 }, subnetMask: '255.255.255.0', gateway: '192.168.1.1' },
    },
  });
  const { id: dh } = await save('network', {
    name: 'DH',
    protocol: 'dhPlus',
    protocolConfig: { dhPlus: { baud: '57.6k' } },
  });
  return { repository, save, lan, dh };
}

describe('network checks on save and edit', () => {
  it('warn of an address another record already has on the Network, and of the subnet', async () => {
    const { repository, save, lan } = await withNetworks();
    const first = await save('device', {
      name: 'Drive 1',
      ports: [port('e1', lan, '192.168.1.20')],
    });
    expect(first.warnings).toEqual([]);

    const second = await save('device', {
      name: 'Drive 2',
      ports: [port('e1', lan, '192.168.1.20'), port('e2', lan, '10.0.0.5')],
    });
    expect(second.warnings).toEqual([
      {
        path: 'ports.0.params.ipAddress',
        message: 'Another port on this network has the same IP address',
      },
      {
        path: 'ports.1.params.ipAddress',
        message: "Outside the network's subnet 192.168.1.0/24",
      },
    ]);

    // A record's own stored ports never clash with its new values.
    const edited = await repository.edit(first.id, 'ports', [port('e1', lan, '192.168.1.21')]);
    expect(edited).toMatchObject({ ok: true, warnings: [] });
    const clash = await repository.edit(first.id, 'ports', [port('e1', lan, '192.168.1.20')]);
    expect(clash.ok && clash.warnings.map((w) => w.message)).toEqual([
      'Another port on this network has the same IP address',
    ]);
  });

  it('forget the ports of a deleted record, and skip unknown or deleted Networks', async () => {
    const { repository, save, lan, dh } = await withNetworks();
    const first = await save('device', { name: 'A', ports: [port('e1', lan, '192.168.1.20')] });
    await repository.delete(first.id);
    const again = await save('device', { name: 'B', ports: [port('e1', lan, '192.168.1.20')] });
    expect(again.warnings).toEqual([]);

    const nodes = await save('device', {
      name: 'C',
      ports: [
        { id: 'e1', number: '1', networkId: dh, params: { nodeAddress: '07' } },
        { id: 'e2', number: '2', networkId: dh, params: { nodeAddress: '07' } },
        port('e3', 'missing', 'x'),
      ],
    });
    expect(nodes.warnings.map((w) => w.path)).toEqual([
      'ports.0.params.nodeAddress',
      'ports.1.params.nodeAddress',
    ]);
  });

  it('give the starting text of a new IP address on a Network', async () => {
    const { repository, save, lan, dh } = await withNetworks();
    const { id: device } = await save('device', { name: 'Not a network' });
    expect(await repository.networks.portPrefill(device)).toEqual({});
    expect(await repository.networks.portPrefill(lan)).toEqual({ ipAddress: '192.168.1.' });
    expect(await repository.networks.portPrefill(dh)).toEqual({});
    expect(await repository.networks.portPrefill('missing')).toEqual({});
  });

  it('give the port parameters and starting text of a Network, when it has a protocol', async () => {
    const { repository, save, lan, dh } = await withNetworks();
    const lanForm = await repository.networks.portForm(lan);
    expect(lanForm?.fields.map((field) => field.id)).toEqual(['ipAddress']);
    expect(lanForm?.prefill).toEqual({ ipAddress: '192.168.1.' });
    const dhForm = await repository.networks.portForm(dh);
    expect(dhForm?.fields.map((field) => field.id)).toEqual(['nodeAddress']);
    expect(dhForm?.prefill).toEqual({});
    const { id: bare } = await save('network', { name: 'No protocol yet' });
    expect(await repository.networks.portForm(bare)).toBeUndefined();
    expect(await repository.networks.portForm('missing')).toBeUndefined();
  });
});
