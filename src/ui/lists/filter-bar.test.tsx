// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AlertOptions } from '@ionic/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSES, USER_DATA, type ClassDefinition } from '../../domain/index.ts';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { ClassListPage } from './class-list-page.tsx';
import { cascadeData, filterChoices, withChoice, type ChosenFilters } from './filter-bar.tsx';

/** The alerts the bar asked for, so a test can read them and press their buttons. */
const alerts: AlertOptions[] = [];

vi.mock('@ionic/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ionic/react')>();
  const present = (options: AlertOptions | string) => {
    alerts.push(typeof options === 'string' ? { message: options } : options);
    return Promise.resolve();
  };
  return { ...actual, useIonAlert: () => [present, () => Promise.resolve()] };
});

afterEach(() => {
  cleanup();
  alerts.length = 0;
});

const device = CLASSES.get('device') as ClassDefinition;

/** The device class with a custom pick-list, a yes/no and a text field. */
const custom: ClassDefinition = {
  ...device,
  fields: [
    ...device.fields,
    {
      id: USER_DATA,
      type: 'group',
      label: 'Custom fields',
      required: false,
      hidden: false,
      fields: [
        {
          id: 'zone',
          type: 'enum',
          label: 'Zone',
          required: false,
          hidden: false,
          options: [{ value: 'a', label: 'Zone A' }],
        },
        { id: 'critical', type: 'boolean', label: 'Critical', required: false, hidden: false },
        { id: 'old', type: 'boolean', label: 'Old', required: false, hidden: true },
        { id: 'note', type: 'text', label: 'Note', required: false, hidden: false },
      ],
    },
  ],
};

const linked = (key: string, recordId: string) => ({
  key,
  text: key,
  filter: { kind: 'linked', recordId } as const,
});

describe('filter helpers', () => {
  it('offer the card’s classes, then custom pick-list and yes/no fields that show', () => {
    expect(filterChoices(device).map((c) => c.key)).toEqual([
      'area',
      'power',
      'safetyCircuit',
      'network',
    ]);
    const choices = filterChoices(custom);
    expect(choices.map((c) => c.label)).toEqual([
      'Area',
      'Power',
      'Safety Circuit',
      'Network',
      'Zone',
      'Critical',
    ]);
    const critical = choices.at(-1);
    expect(critical?.kind === 'value' ? critical.options.map((o) => o.label) : []).toEqual([
      'Yes',
      'No',
    ]);
    expect(filterChoices(CLASSES.get('area') as ClassDefinition)).toEqual([]);
  });

  it('cascade a filter’s options from the value chosen for the field it depends on', () => {
    const [area, power, , network] = filterChoices(device);
    if (area === undefined || power === undefined || network === undefined) throw new Error();
    const chosen: ChosenFilters = { area: linked('area', 'a1') };
    expect(cascadeData(device, power, chosen)).toEqual({ area: ['a1'] });
    expect(cascadeData(device, power, {})).toEqual({});
    expect(cascadeData(device, network, chosen)).toEqual({});
  });

  it('clear the filters cascading from one that changes', () => {
    const [area, power, , network] = filterChoices(device);
    if (area === undefined || power === undefined || network === undefined) throw new Error();
    const chosen: ChosenFilters = {
      area: linked('area', 'a1'),
      power: linked('power', 'p1'),
      network: linked('network', 'n1'),
    };
    expect(Object.keys(withChoice(device, chosen, area, undefined))).toEqual(['network']);
    expect(Object.keys(withChoice(device, chosen, network, undefined))).toEqual(['area', 'power']);
    expect(withChoice(device, chosen, area, linked('area', 'a2'))['area']?.filter).toEqual({
      kind: 'linked',
      recordId: 'a2',
    });
  });
});

/** Waits for an alert headed `header` and returns its radio labels. */
async function picker(header: string): Promise<string[]> {
  await waitFor(() => {
    expect(alerts.at(-1)?.header).toBe(header);
  });
  return (alerts.at(-1)?.inputs ?? []).map((input) => String(input.label));
}

/** Presses the last alert's Filter button with radio `index` chosen. */
function choose(index: number) {
  const button = alerts.at(-1)?.buttons?.find((b) => typeof b !== 'string' && b.text === 'Filter');
  if (button === undefined || typeof button === 'string') throw new Error('no Filter button');
  void button.handler?.(index);
}

const cardNames = () =>
  [...document.querySelectorAll('ion-card')].map((card) => card.querySelector('h2')?.textContent);

/** The chip labelled `text`. */
const chip = (text: string) => {
  const found = [...document.querySelectorAll('ion-chip')].find(
    (c) => c.textContent.trim() === text,
  );
  if (found === undefined) throw new Error(`no chip ${text}`);
  return found;
};

describe('a filtered class list', () => {
  it('narrows the cards by chosen filters, cascading Power from Area, and clears them', async () => {
    const { services, project, save } = await testApp();
    const line = await save('area', { name: 'Line 1' });
    const annex = await save('area', { name: 'Annex' });
    const ps1 = await save('power', { name: 'PS-1', area: [line] });
    await save('power', { name: 'PS-9', area: [annex] });
    await save('device', { name: 'VFD-1', area: [line], power: [ps1] });
    await save('device', { name: 'VFD-2', area: [line] });
    await save('device', { name: 'Pump', area: [annex] });
    renderInProject(
      services,
      `/p/${project}/devices`,
      '/p/:projectId/devices',
      <ClassListPage classId="device" root />,
    );
    await screen.findByText('Pump');
    expect(cardNames()).toEqual(['Pump', 'VFD-1', 'VFD-2']);

    fireEvent.click(chip('Area'));
    expect(await picker('Filter by Area')).toEqual(['Annex', 'Line 1']);
    choose(1);
    await waitFor(() => {
      expect(cardNames()).toEqual(['VFD-1', 'VFD-2']);
    });

    fireEvent.click(chip('Power'));
    expect(await picker('Filter by Power')).toEqual(['PS-1']);
    choose(0);
    await waitFor(() => {
      expect(cardNames()).toEqual(['VFD-1']);
    });
    expect(chip('Power: PS-1')).toBeTruthy();

    // Clearing Area clears Power, which cascades from it.
    fireEvent.click(chip('Area: Line 1'));
    await waitFor(() => {
      expect(cardNames()).toEqual(['Pump', 'VFD-1', 'VFD-2']);
    });
    expect(chip('Power')).toBeTruthy();

    fireEvent.click(chip('Area'));
    await picker('Filter by Area');
    choose(0);
    fireEvent.click(await screen.findByText('Safety Circuit'));
    await waitFor(() => {
      expect(alerts.at(-1)?.header).toBe('No Safety Circuit to filter by');
    });
    await waitFor(() => {
      expect(cardNames()).toEqual(['Pump']);
    });
    fireEvent.click(chip('Clear filters'));
    await waitFor(() => {
      expect(cardNames()).toEqual(['Pump', 'VFD-1', 'VFD-2']);
    });
  });

  it('says when nothing matches', async () => {
    const { services, project, save } = await testApp();
    const line = await save('area', { name: 'Line 1' });
    await save('device', { name: 'VFD-1' });
    renderInProject(
      services,
      `/p/${project}/devices`,
      '/p/:projectId/devices',
      <ClassListPage classId="device" root />,
    );
    await screen.findByText('VFD-1');
    fireEvent.click(chip('Area'));
    expect(await picker('Filter by Area')).toEqual(['Line 1']);
    expect(line).toBeTruthy();
    choose(0);
    expect(await screen.findByText('No Devices match these filters.')).toBeTruthy();
  });
});
