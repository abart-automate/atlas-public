// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AlertOptions } from '@ionic/react';
import type { ChildrenField } from '../../domain/index.ts';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { CurrentTab } from '../current-tab.tsx';
import { blockerText } from './children-field.tsx';
import { FieldView } from './field-view.tsx';

/** The alerts the field asked for, so a test can read them and press their buttons. */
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

const cards: ChildrenField = {
  id: 'cards',
  type: 'children',
  label: 'Cards',
  childClass: 'card',
  required: true,
  hidden: false,
};

/** An app with a Controller holding Cards Slot 2 and Slot 10 (a network card with a port). */
async function withRack() {
  const app = await testApp();
  const rack = await app.save('controller', { name: 'Rack' });
  const add = async (name: string, data: Record<string, unknown> = {}) => {
    const draft = app.repository.newDraft(app.project, 'card');
    const saved = await app.repository.saveChild(
      { ...draft, data: { ...draft.data, name, ...data } },
      { recordId: rack, path: 'cards' },
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
    return draft.id;
  };
  const slot2 = await add('Slot 2', { type: 'io' });
  const slot10 = await add('Slot 10', {
    type: 'network',
    ports: [{ id: 'n1', number: '1', networkId: '', params: {} }],
  });
  return { ...app, rack, slot2, slot10 };
}

/** Renders the Cards field of `rack` as stored, in the Panels tab. */
async function showCards(
  app: Awaited<ReturnType<typeof withRack>>,
  props: { readonly draft?: boolean; readonly onStoredChange?: () => void } = {},
) {
  const stored = await app.repository.get(app.rack);
  renderInProject(
    app.services,
    `/p/${app.project}`,
    '/p/:projectId',
    <CurrentTab tab="panels">
      <FieldView
        field={cards}
        path="cards"
        value={stored?.data['cards']}
        errors={[]}
        warnings={[]}
        onChange={vi.fn()}
        recordId={app.rack}
        {...props}
      />
    </CurrentTab>,
  );
  await screen.findByText('Cards *');
}

/** Presses the button labelled `text` of the last alert. */
function press(text: string) {
  const button = alerts.at(-1)?.buttons?.find((b) => typeof b !== 'string' && b.text === text);
  if (button === undefined || typeof button === 'string') throw new Error(`no ${text} button`);
  void button.handler?.({});
}

describe('ChildrenFieldView', () => {
  it('lists the children in order, each opening in the tab, and adds one into this field', async () => {
    const app = await withRack();
    await showCards(app);
    const slot2 = (await screen.findByText('Slot 2')).closest('ion-item');
    expect((slot2 as unknown as { routerLink: string }).routerLink).toBe(
      `/p/${app.project}/panels/r/${app.slot2}`,
    );
    const names = Array.from(
      document.querySelectorAll('ion-item-sliding ion-label'),
      (l) => l.textContent,
    );
    expect(names).toEqual(['Slot 2', 'Slot 10']);
    const add = screen.getByText('Add').closest('ion-button');
    expect((add as unknown as { routerLink: string }).routerLink).toBe(
      `/p/${app.project}/panels/new/card?parent=${app.rack}&field=cards`,
    );
  });

  it('cannot add to a draft', async () => {
    const app = await testApp();
    renderInProject(
      app.services,
      `/p/${app.project}`,
      '/p/:projectId',
      <FieldView
        field={cards}
        path="cards"
        value={[]}
        errors={[]}
        warnings={[]}
        onChange={vi.fn()}
        recordId="draft-1"
        draft
      />,
    );
    expect(await screen.findByText('Save first to add a Card')).toBeTruthy();
    expect(screen.queryByText('Add')).toBeNull();
  });

  it('deletes a child after a confirmation, and tells the form', async () => {
    const app = await withRack();
    const onStoredChange = vi.fn();
    await showCards(app, { onStoredChange });
    await screen.findByText('Slot 2');
    fireEvent.click(document.querySelectorAll('ion-item-option')[0] as Element);
    await waitFor(() => {
      expect(alerts.at(-1)?.header).toBe('Delete “Slot 2”?');
    });
    press('Delete');
    await waitFor(() => {
      expect(onStoredChange).toHaveBeenCalled();
    });
    expect((await app.repository.get(app.slot2))?.deleted).toBe(true);
    expect((await app.repository.get(app.rack))?.data['cards']).toEqual([app.slot10]);
    await waitFor(() => {
      expect(screen.queryByText('Slot 2')).toBeNull();
    });
  });

  it('names what blocks a delete, and deletes nothing', async () => {
    const app = await withRack();
    await app.save('networkSwitch', {
      name: 'SW1',
      switchPorts: [{ id: 's1', number: '1', link: { recordId: app.slot10, portId: 'n1' } }],
    });
    await showCards(app);
    await screen.findByText('Slot 10');
    fireEvent.click(document.querySelectorAll('ion-item-option')[1] as Element);
    await waitFor(() => {
      expect(alerts.at(-1)?.header).toBe('“Slot 10” cannot be deleted yet');
    });
    expect(alerts.at(-1)?.message).toContain('SW1 › Switch ports');
    expect((await app.repository.get(app.slot10))?.deleted).toBe(false);
  });

  it('writes a blocker as record and field label', () => {
    const reference = {
      recordId: 'x',
      classId: 'networkSwitch',
      recordName: '',
      fromPath: 'nowhere',
      blocksDelete: true,
    } as unknown as Parameters<typeof blockerText>[0];
    expect(blockerText(reference)).toBe('Unnamed › nowhere');
  });
});
