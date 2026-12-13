// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SwitchPortRow, SwitchPortsField } from '../../domain/index.ts';
import type { PortCandidate } from '../../persistence/links.ts';
import { closeModals, ControlledField } from '../__fixtures__/field-test.tsx';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { candidatesByRecord, linkText, switchPortSummary } from './switch-ports-field.tsx';

afterEach(async () => {
  await closeModals();
  cleanup();
  document.body.replaceChildren();
});

const field: SwitchPortsField = {
  id: 'switchPorts',
  type: 'switchPorts',
  label: 'Switch ports',
  required: false,
  hidden: false,
};

/**
 * An app with an Ethernet Network on VLAN 10, a Drive with two ports on it (one already linked
 * from another switch), and that other switch, SW2, with a free port (an uplink).
 */
async function withPorts() {
  const app = await testApp();
  const lan = await app.save('network', {
    name: 'LAN 10',
    protocol: 'ethernet',
    protocolConfig: {
      ethernet: { vlanId: { value: 10 }, subnetMask: '255.255.255.0', gateway: '10.0.0.1' },
    },
  });
  const port = (id: string, number: string) => ({ id, number, networkId: lan, params: {} });
  const drive = await app.save('device', {
    name: 'Drive',
    ports: [port('e2', '2'), port('e1', '1')],
  });
  const sw2 = await app.save('networkSwitch', {
    name: 'SW2',
    switchPorts: [
      { id: 'u1', number: '24', vlanId: 99 },
      { id: 'u2', number: '1', link: { recordId: drive, portId: 'e2' } },
    ],
  });
  return { ...app, drive, sw2 };
}

/** Renders switch ports holding `initial` for switch `recordId`. */
async function showSwitchPorts(
  app: Awaited<ReturnType<typeof withPorts>>,
  initial: readonly SwitchPortRow[] | undefined,
) {
  const onChange = vi.fn();
  renderInProject(
    app.services,
    `/p/${app.project}`,
    '/p/:projectId',
    <ControlledField
      field={field}
      path="switchPorts"
      recordId="sw1"
      initial={initial}
      onChange={onChange}
    />,
  );
  await screen.findByText('Switch ports');
  return onChange;
}

/** The modal holding the link picker: the open one without inputs. */
function picker(): HTMLElement {
  const found = Array.from(document.querySelectorAll('ion-modal')).find(
    (modal) =>
      modal.querySelector('ion-input') === null && modal.querySelector('ion-header') !== null,
  );
  if (found === undefined) throw new Error('no picker');
  return found;
}

/** The row's sheet: the modal with inputs. */
function sheet(): HTMLElement {
  const found = document.querySelector('ion-input')?.closest('ion-modal');
  if (found === null || found === undefined) throw new Error('no sheet');
  return found;
}

/** The last rows the change spy was given. */
function lastRows(onChange: ReturnType<typeof vi.fn>): readonly SwitchPortRow[] {
  return (onChange.mock.lastCall?.[0] ?? []) as readonly SwitchPortRow[];
}

const candidate = (recordId: string, recordName: string, portId: string, portNumber: string) =>
  ({
    recordId,
    classId: 'device',
    recordName,
    fieldPath: 'ports',
    portId,
    portNumber,
    uplink: false,
  }) satisfies PortCandidate;

describe('switch port text', () => {
  it('shows a link by record and port, or says it is gone', () => {
    const found = { recordId: 'd', classId: 'device', recordName: 'Drive', portNumber: '3' };
    expect(linkText(found)).toBe('Drive › Port 3');
    expect(linkText({ ...found, recordName: '', portNumber: ' ' })).toBe(
      '(no name) › Port (no number)',
    );
    expect(linkText(undefined)).toBe('Linked port not found');
  });

  it('summarises a row by number, VLAN and link', () => {
    const linked = new Map([
      ['d|e1', { recordId: 'd', classId: 'device', recordName: 'Drive', portNumber: '1' }],
    ]);
    expect(
      switchPortSummary(
        { id: 'r', number: '5', vlanId: 10, link: { recordId: 'd', portId: 'e1' } },
        linked,
      ),
    ).toEqual({ title: 'Port 5', detail: 'VLAN 10 · Drive › Port 1' });
    expect(switchPortSummary({ id: 'r', number: '' }, linked)).toEqual({
      title: 'Port (no number)',
      detail: '',
    });
  });

  it('groups candidates by record, in natural order', () => {
    const groups = candidatesByRecord([
      candidate('b', 'Pump 10', 'p10', '10'),
      candidate('a', 'Pump 9', 'p2', '2'),
      candidate('b', 'Pump 10', 'p9', '9'),
    ]);
    expect(groups.map((g) => [g.first.recordName, g.ports.map((p) => p.portNumber)])).toEqual([
      ['Pump 9', ['2']],
      ['Pump 10', ['9', '10']],
    ]);
  });
});

describe('SwitchPortsFieldView', () => {
  it('lists each switch port with its VLAN and what it links to', async () => {
    const app = await withPorts();
    await showSwitchPorts(app, [
      { id: 'r1', number: '3', vlanId: 10, link: { recordId: app.drive, portId: 'e1' } },
    ]);
    expect(screen.getByText('Port 3')).toBeTruthy();
    expect(await screen.findByText('VLAN 10 · Drive › Port 1')).toBeTruthy();
  });

  it('sets a VLAN, then links a free port on it, chosen record first', async () => {
    const app = await withPorts();
    const onChange = await showSwitchPorts(app, [{ id: 'r1', number: '3' }]);
    fireEvent.click(screen.getByText('Port 3'));
    const vlan = await waitFor(() => sheet().querySelectorAll('ion-input')[1]);
    act(() => {
      vlan?.dispatchEvent(new CustomEvent('ionInput', { detail: { value: '10' }, bubbles: true }));
      vlan?.dispatchEvent(new CustomEvent('ionBlur', { detail: {}, bubbles: true }));
    });
    expect(lastRows(onChange)).toEqual([{ id: 'r1', number: '3', vlanId: 10 }]);

    fireEvent.click(within(sheet()).getByText('Choose'));
    const drive = await waitFor(() => within(picker()).getByText('Drive'));
    expect(within(picker()).getByText('Device · 1 free port')).toBeTruthy();
    expect(within(picker()).getByText('SW2')).toBeTruthy();
    expect(within(picker()).queryByText('Unlink')).toBeNull();
    fireEvent.click(drive);
    fireEvent.click(await waitFor(() => within(picker()).getByText('Port 1')));
    await waitFor(() => {
      expect(lastRows(onChange)).toEqual([
        { id: 'r1', number: '3', vlanId: 10, link: { recordId: app.drive, portId: 'e1' } },
      ]);
    });
  });

  it('offers only uplinks without a VLAN, marks them, and goes back to the records', async () => {
    const app = await withPorts();
    const onChange = await showSwitchPorts(app, [{ id: 'r1', number: '3' }]);
    fireEvent.click(screen.getByText('Port 3'));
    fireEvent.click(await waitFor(() => within(sheet()).getByText('Choose')));
    const sw2 = await waitFor(() => within(picker()).getByText('SW2'));
    expect(within(picker()).queryByText('Drive')).toBeNull();
    fireEvent.click(sw2);
    expect(await waitFor(() => within(picker()).getByText('Uplink'))).toBeTruthy();
    fireEvent.click(within(picker()).getByText('‹ Back'));
    expect(await waitFor(() => within(picker()).getByText('SW2'))).toBeTruthy();
    fireEvent.click(within(picker()).getByText('Cancel'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('unlinks, and leaves out ports this switch already links', async () => {
    const app = await withPorts();
    const onChange = await showSwitchPorts(app, [
      { id: 'r1', number: '3', vlanId: 10, link: { recordId: app.drive, portId: 'e1' } },
    ]);
    fireEvent.click(screen.getByText('Port 3'));
    fireEvent.click(await waitFor(() => within(sheet()).getByText('Change')));
    const unlink = await waitFor(() => within(picker()).getByText('Unlink'));
    await waitFor(() => {
      expect(within(picker()).getByText('SW2')).toBeTruthy();
    });
    expect(within(picker()).queryByText('Drive')).toBeNull();
    fireEvent.click(unlink);
    expect(lastRows(onChange)).toEqual([{ id: 'r1', number: '3', vlanId: 10 }]);
  });

  it('says when nothing is free', async () => {
    const app = await testApp();
    renderInProject(
      app.services,
      `/p/${app.project}`,
      '/p/:projectId',
      <ControlledField
        field={field}
        path="switchPorts"
        initial={[{ id: 'r1', number: '3', vlanId: 20 }]}
        onChange={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByText('Port 3'));
    fireEvent.click(await waitFor(() => within(sheet()).getByText('Choose')));
    expect(
      await waitFor(() => within(picker()).getByText('No free ports on VLAN 20')),
    ).toBeTruthy();
  });
});
