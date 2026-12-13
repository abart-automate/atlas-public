// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AlertOptions, ToastOptions } from '@ionic/react';
import { arrowRedo, arrowUndo } from 'ionicons/icons';
import { recordKeys, recordValues } from '../../domain/index.ts';
import { typeInto } from '../__fixtures__/field-test.tsx';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { NewRecordPage } from './new-record-page.tsx';
import { RecordPage } from './record-page.tsx';

/** The toasts the pages asked for. */
const toasts: ToastOptions[] = [];
/** The alerts the pages asked for, so a test can press their buttons. */
const alerts: AlertOptions[] = [];

vi.mock('@ionic/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ionic/react')>();
  const present = (options: ToastOptions | string) => {
    toasts.push(typeof options === 'string' ? { message: options } : options);
    return Promise.resolve();
  };
  const alert = (options: AlertOptions | string) => {
    alerts.push(typeof options === 'string' ? { message: options } : options);
    return Promise.resolve();
  };
  return {
    ...actual,
    useIonToast: () => [present, () => undefined],
    useIonAlert: () => [alert, () => Promise.resolve()],
    // Outside an Ionic router there is no history to go back through.
    useIonRouter: () => ({ canGoBack: () => false, goBack: () => undefined }),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toasts.length = 0;
  alerts.length = 0;
});

const NEW = '/p/:projectId/hierarchy/new/:classId';
const RECORD = '/p/:projectId/hierarchy/r/:recordId';

type App = Awaited<ReturnType<typeof testApp>>;

/** Opens the new-record screen of `classId` (with `query`), with the record screen beside it. */
function openNew(app: App, classId: string, query = '') {
  return renderInProject(
    app.services,
    `/p/${app.project}/hierarchy/new/${classId}${query}`,
    NEW,
    <NewRecordPage />,
    [{ pattern: RECORD, page: <RecordPage /> }],
  );
}

/** Opens the screen of record `id`. */
function openRecord(app: App, id: string) {
  return renderInProject(
    app.services,
    `/p/${app.project}/hierarchy/r/${id}`,
    RECORD,
    <RecordPage />,
  );
}

/** The icons of the toolbar's icon-only buttons (Ionic moves their labels inside). */
const ICONS: Readonly<Record<string, string>> = { Undo: arrowUndo, Redo: arrowRedo };

/** Whether `button` reads `name`, or shows the icon of button `name`. */
function isButton(button: Element, name: string): boolean {
  const icon = button.querySelector('ion-icon') as unknown as { icon?: unknown } | null;
  return button.textContent === name || (icon !== null && icon.icon === ICONS[name]);
}

/** The ion-button reading `name`, or showing its icon. */
function ionButton(name: string): Element {
  const target = Array.from(document.querySelectorAll('ion-button')).find((b) => isButton(b, name));
  if (target === undefined) throw new Error(`no ${name} button`);
  return target;
}

/** Taps the button labelled or reading `name`. */
function tap(name: string) {
  const target = ionButton(name);
  act(() => {
    fireEvent.click(target);
  });
}

/** Whether the button labelled `label` is disabled. */
function disabled(label: string): boolean {
  const target = ionButton(label);
  return (
    (target as unknown as { disabled?: boolean }).disabled === true ||
    target.hasAttribute('disabled')
  );
}

/** Waits until the form's sections show their fields. */
async function fieldsShown(container: HTMLElement) {
  await waitFor(() => {
    expect(container.querySelectorAll('ion-input').length).toBeGreaterThan(0);
  });
}

/** The Areas stored in the project, by name. */
async function areaNames(app: App): Promise<string[]> {
  const rows = await app.repository.list(app.project, 'area');
  return rows.map((row) => recordKeys(recordValues(row)).name);
}

describe('NewRecordPage', () => {
  it('keeps a draft until Save, then opens the saved record', async () => {
    const app = await testApp();
    const { container } = openNew(app, 'area');
    expect(await screen.findByText('New Area')).toBeTruthy();
    await fieldsShown(container);
    typeInto(container, 0, 'Hall A');
    expect(await areaNames(app)).toEqual([]);
    expect(screen.getByText(/^\d+% complete$/)).toBeTruthy();
    tap('Save');
    expect(await screen.findByText('Hall A')).toBeTruthy();
    expect(await areaNames(app)).toEqual(['Hall A']);
  });

  it('shows the errors of a refused save, and checks again as they are fixed', async () => {
    const app = await testApp();
    vi.spyOn(app.repository, 'save').mockResolvedValueOnce({
      ok: false,
      errors: [{ path: 'name', message: 'Name is wrong' }],
      warnings: [{ path: '', message: 'Whole record looks odd' }],
    });
    const check = vi.spyOn(app.repository, 'checkDraft');
    const { container } = openNew(app, 'area');
    await fieldsShown(container);
    typeInto(container, 0, 'Bad');
    expect(check).not.toHaveBeenCalled();
    tap('Save');
    expect(await screen.findByText('Name is wrong')).toBeTruthy();
    expect(screen.getByText('Whole record looks odd')).toBeTruthy();
    typeInto(container, 0, 'Good');
    await waitFor(() => {
      expect(screen.queryByText('Name is wrong')).toBeNull();
    });
    expect(check).toHaveBeenCalled();
    expect(await areaNames(app)).toEqual([]);
  });

  it('says why when the save fails outright', async () => {
    const app = await testApp();
    vi.spyOn(app.repository, 'save').mockRejectedValueOnce(new Error('disk full'));
    openNew(app, 'area');
    expect(await screen.findByText('New Area')).toBeTruthy();
    tap('Save');
    expect(await screen.findByText('Could not save: Error: disk full')).toBeTruthy();
  });

  it('saves a child into its parent’s list', async () => {
    const app = await testApp();
    const rack = await app.save('controller', { name: 'Rack' });
    const { container } = openNew(app, 'card', `?parent=${rack}&field=cards`);
    expect(await screen.findByText('New Card')).toBeTruthy();
    await fieldsShown(container);
    typeInto(container, 0, 'Slot 1');
    tap('Save');
    expect(await screen.findByText('Slot 1')).toBeTruthy();
    const parent = await app.repository.get(rack);
    expect(parent?.data['cards']).toHaveLength(1);
  });

  it('says so for a class that does not exist', async () => {
    const app = await testApp();
    openNew(app, 'robot');
    expect(await screen.findByText(/^Could not start a new record/)).toBeTruthy();
  });
});

describe('RecordPage', () => {
  it('commits each change, and undoes and redoes it', async () => {
    const app = await testApp();
    const id = await app.save('area', { name: 'Hall A' });
    const { container } = openRecord(app, id);
    expect(await screen.findByText('Hall A')).toBeTruthy();
    await fieldsShown(container);
    expect(disabled('Undo')).toBe(true);
    typeInto(container, 0, 'Hall B');
    await waitFor(async () => {
      expect(await areaNames(app)).toEqual(['Hall B']);
    });
    await waitFor(() => {
      expect(disabled('Undo')).toBe(false);
    });
    tap('Undo');
    await waitFor(async () => {
      expect(await areaNames(app)).toEqual(['Hall A']);
    });
    expect(await screen.findByText('Hall A')).toBeTruthy();
    await waitFor(() => {
      expect(disabled('Redo')).toBe(false);
    });
    tap('Redo');
    await waitFor(async () => {
      expect(await areaNames(app)).toEqual(['Hall B']);
    });
    expect(toasts).toEqual([]);
  });

  it('names the record an undo changed when it is another one', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: 'Hall A' });
    const annex = await app.save('area', { name: 'Annex' });
    await app.repository.edit(annex, 'name', 'Annex 2');
    const { container } = openRecord(app, hall);
    expect(await screen.findByText('Hall A')).toBeTruthy();
    await fieldsShown(container);
    await waitFor(() => {
      expect(disabled('Undo')).toBe(false);
    });
    tap('Undo');
    await waitFor(() => {
      expect(toasts.map((toast) => toast.message)).toEqual(['Undid a change to Annex']);
    });
  });

  it('keeps a refused change on screen with its errors', async () => {
    const app = await testApp();
    const id = await app.save('area', { name: 'Hall A' });
    vi.spyOn(app.repository, 'edit').mockResolvedValueOnce({
      ok: false,
      errors: [{ path: 'name', message: 'Name is wrong' }],
      warnings: [],
    });
    const { container } = openRecord(app, id);
    expect(await screen.findByText('Hall A')).toBeTruthy();
    await fieldsShown(container);
    typeInto(container, 0, 'Bad');
    expect(await screen.findByText('Name is wrong')).toBeTruthy();
    expect(screen.getByText('Bad')).toBeTruthy();
    expect(await areaNames(app)).toEqual(['Hall A']);
  });

  it('tells the user when a change cannot be written', async () => {
    const app = await testApp();
    const id = await app.save('area', { name: 'Hall A' });
    vi.spyOn(app.repository, 'edit').mockRejectedValueOnce(new Error('disk full'));
    const { container } = openRecord(app, id);
    expect(await screen.findByText('Hall A')).toBeTruthy();
    await fieldsShown(container);
    typeInto(container, 0, 'Hall B');
    await waitFor(() => {
      expect(toasts.map((toast) => toast.message)).toEqual([
        'Could not save the change: Error: disk full',
      ]);
    });
  });

  it('shows the warnings that depend on other records when it opens', async () => {
    const app = await testApp();
    const id = await app.save('area', { name: 'Hall A' });
    vi.spyOn(app.repository, 'check').mockResolvedValue({
      errors: [],
      warnings: [{ path: 'name', message: 'Another Area has this name' }],
    });
    openRecord(app, id);
    expect(await screen.findByText('Another Area has this name')).toBeTruthy();
  });

  it('says so for a deleted record', async () => {
    const app = await testApp();
    const id = await app.save('area', { name: 'Gone' });
    await app.repository.delete(id);
    openRecord(app, id);
    expect(await screen.findByText(/^This record was deleted/)).toBeTruthy();
  });

  it('deletes the record through the delete rules, then leaves its screen', async () => {
    const app = await testApp();
    const id = await app.save('area', { name: 'Hall A' });
    renderInProject(app.services, `/p/${app.project}/hierarchy/r/${id}`, RECORD, <RecordPage />, [
      { pattern: '/p/:projectId/hierarchy', page: <p>Tab root</p> },
    ]);
    expect(await screen.findByText('Hall A')).toBeTruthy();
    tap('Delete Area');
    await waitFor(() => {
      expect(alerts.at(-1)?.header).toBe('Delete “Hall A”?');
    });
    pressAlert('Cancel');
    expect(await areaNames(app)).toEqual(['Hall A']);
    tap('Delete Area');
    await waitFor(() => {
      expect(alerts).toHaveLength(2);
    });
    pressAlert('Delete');
    expect(await screen.findByText('Tab root')).toBeTruthy();
    expect(await areaNames(app)).toEqual([]);
  });
});

/** Presses the button labelled `text` of the last alert. */
function pressAlert(text: string) {
  const button = alerts.at(-1)?.buttons?.find((b) => typeof b !== 'string' && b.text === text);
  if (button === undefined || typeof button === 'string') throw new Error(`no ${text} button`);
  void button.handler?.({});
}
