// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PortRow, PortsField } from '../../domain/index.ts';
import { closeModals, ControlledField } from '../__fixtures__/field-test.tsx';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { portSummary } from './ports-field.tsx';

afterEach(async () => {
  await closeModals();
  cleanup();
  document.body.replaceChildren();
});

const portsField: PortsField = {
  id: 'ports',
  type: 'ports',
  label: 'Ports',
  required: false,
  hidden: false,
};

/** An app with an Ethernet Network (192.168.1.0/24), a DH+ Network and one with no protocol. */
async function withNetworks() {
  const app = await testApp();
  const lan = await app.save('network', {
    name: 'Plant LAN',
    protocol: 'ethernet',
    protocolConfig: {
      ethernet: { vlanId: { value: 1 }, subnetMask: '255.255.255.0', gateway: '192.168.1.1' },
    },
  });
  const dh = await app.save('network', {
    name: 'DH link',
    protocol: 'dhPlus',
    protocolConfig: { dhPlus: { baud: '57.6k' } },
  });
  const bare = await app.save('network', { name: 'Unset' });
  return { ...app, lan, dh, bare };
}

/** Renders the ports field holding `initial`. */
async function showPorts(
  app: Awaited<ReturnType<typeof withNetworks>>,
  initial: readonly PortRow[] | undefined,
  field: PortsField = portsField,
) {
  const onChange = vi.fn();
  renderInProject(
    app.services,
    `/p/${app.project}`,
    '/p/:projectId',
    <ControlledField field={field} path="ports" initial={initial} onChange={onChange} />,
  );
  await screen.findByText('Ports');
  return onChange;
}

/** The port's sheet: the modal with inputs and no search box. */
function topSheet(): HTMLElement {
  const sheet = Array.from(document.querySelectorAll('ion-modal')).find(
    (modal) =>
      modal.querySelector('ion-input') !== null && modal.querySelector('ion-searchbar') === null,
  );
  if (sheet === undefined) throw new Error('no port sheet');
  return sheet;
}

/** The Network picker: the modal with a search box. */
function picker(): HTMLElement {
  const found = document.querySelector('ion-searchbar')?.closest('ion-modal');
  if (found === null || found === undefined) throw new Error('no picker');
  return found;
}

/** The last port the change spy was given. */
function lastPort(onChange: ReturnType<typeof vi.fn>): PortRow | undefined {
  const ports = onChange.mock.lastCall?.[0] as readonly PortRow[] | undefined;
  return ports?.[ports.length - 1];
}

/** Fires an Ionic event on `element`. */
function fireOn(element: Element | undefined, name: string, detail: unknown) {
  if (element === undefined) throw new Error(`nothing to fire ${name} on`);
  act(() => {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  });
}

/** Picks Network `name` in the open port sheet. */
async function chooseNetwork(name: string) {
  fireEvent.click(within(topSheet()).getByText(/^(Choose|Change)$/));
  fireEvent.click(await waitFor(() => within(picker()).getByText(name)));
}

describe('portSummary', () => {
  it('titles a port by its number, then its Network and parameters', () => {
    const port = { id: 'p', number: ' 1 ', networkId: 'n', params: { ipAddress: '10.0.0.5' } };
    expect(portSummary(port, 'LAN')).toEqual({ title: 'Port 1', detail: 'LAN · 10.0.0.5' });
    expect(portSummary({ ...port, number: '', params: {} }, undefined)).toEqual({
      title: 'Port (no number)',
      detail: '',
    });
  });
});

describe('PortsFieldView', () => {
  it('lists each port with its Network by name', async () => {
    const app = await withNetworks();
    await showPorts(app, [
      { id: 'p1', number: '1', networkId: app.lan, params: { ipAddress: '192.168.1.20' } },
    ]);
    expect(screen.getByText('Port 1')).toBeTruthy();
    expect(await screen.findByText('Plant LAN · 192.168.1.20')).toBeTruthy();
  });

  it('adds a port, puts it on a Network, and starts its IP with the prefix', async () => {
    const app = await withNetworks();
    const onChange = await showPorts(app, undefined);
    fireEvent.click(screen.getByText('Add'));
    expect(await waitFor(() => within(topSheet()).getByText(/Choose a Network/))).toBeTruthy();
    await chooseNetwork('Plant LAN');
    await waitFor(() => {
      expect(lastPort(onChange)?.networkId).toBe(app.lan);
    });
    expect(lastPort(onChange)?.params).toEqual({});

    const ip = await waitFor(() => {
      const found = topSheet().querySelectorAll('ion-input')[1];
      expect((found as unknown as { value?: string } | undefined)?.value).toBe('192.168.1.');
      return found;
    });
    fireOn(ip, 'ionInput', { value: '192.168.1.20' });
    fireOn(ip, 'ionBlur', {});
    expect(lastPort(onChange)?.params).toEqual({ ipAddress: '192.168.1.20' });

    const number = topSheet().querySelectorAll('ion-input')[0];
    fireOn(number, 'ionInput', { value: '2' });
    fireOn(number, 'ionBlur', {});
    expect(lastPort(onChange)).toMatchObject({ number: '2', networkId: app.lan });
  });

  it('keeps only the parameters the new protocol has, or all when it has none', async () => {
    const app = await withNetworks();
    const onChange = await showPorts(app, [
      { id: 'p1', number: '1', networkId: app.lan, params: { ipAddress: '192.168.1.20' } },
    ]);
    fireEvent.click(screen.getByText('Port 1'));
    await screen.findByText('Done');
    await chooseNetwork('Unset');
    await waitFor(() => {
      expect(lastPort(onChange)?.networkId).toBe(app.bare);
    });
    expect(lastPort(onChange)?.params).toEqual({ ipAddress: '192.168.1.20' });
    expect(await within(topSheet()).findByText('This Network has no protocol yet')).toBeTruthy();
    await chooseNetwork('DH link');
    await waitFor(() => {
      expect(lastPort(onChange)?.networkId).toBe(app.dh);
    });
    expect(lastPort(onChange)?.params).toEqual({});
    await waitFor(() => {
      const labels = Array.from(
        topSheet().querySelectorAll('ion-input'),
        (input) => (input as unknown as { label: string }).label,
      );
      expect(labels).toEqual(['Port number', 'Node address *']);
    });
  });

  it('stops offering Add at the most ports allowed', async () => {
    const app = await withNetworks();
    await showPorts(app, [{ id: 'p1', number: '1', networkId: '', params: {} }], {
      ...portsField,
      maxCount: 1,
    });
    expect(screen.queryByText('Add')).toBeNull();
  });
});
