// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AlertOptions } from '@ionic/react';
import type { Reference } from '../../persistence/links.ts';
import { renderInProject, testApp } from '../__fixtures__/test-app.tsx';
import { blockerText, useDeleteRecord, type RecordToDelete } from './use-delete-record.ts';

/** The alerts the hook asked for, so a test can read them and press their buttons. */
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
  vi.restoreAllMocks();
  alerts.length = 0;
});

type App = Awaited<ReturnType<typeof testApp>>;

/** A button that deletes `record` through the hook and reports the outcome. */
function Harness({
  record,
  onDone,
}: {
  readonly record: RecordToDelete;
  readonly onDone: (deleted: boolean) => void;
}) {
  const deleteRecord = useDeleteRecord();
  return <button onClick={() => void deleteRecord(record).then(onDone)}>Go</button>;
}

/** Starts deleting `record` and returns the outcome spy. */
async function start(app: App, record: RecordToDelete) {
  const onDone = vi.fn();
  renderInProject(
    app.services,
    `/p/${app.project}`,
    '/p/:projectId',
    <Harness record={record} onDone={onDone} />,
  );
  fireEvent.click(await screen.findByText('Go'));
  return onDone;
}

/** Waits for an alert headed `header`. */
async function alertHeaded(header: string) {
  await waitFor(() => {
    expect(alerts.at(-1)?.header).toBe(header);
  });
  return alerts.at(-1);
}

/** Presses the button labelled `text` of the last alert, with `value` as the radio choice. */
function press(text: string, value: unknown = {}) {
  const button = alerts.at(-1)?.buttons?.find((b) => typeof b !== 'string' && b.text === text);
  if (button === undefined || typeof button === 'string') throw new Error(`no ${text} button`);
  void button.handler?.(value);
}

/** The labels of the last alert's buttons. */
function buttonTexts(): string[] {
  return (alerts.at(-1)?.buttons ?? []).map((b) => (typeof b === 'string' ? b : b.text));
}

async function isDeleted(app: App, id: string) {
  return (await app.repository.get(id))?.deleted;
}

describe('useDeleteRecord', () => {
  it('deletes a record nothing links to after a confirmation', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: 'Hall' });
    const onDone = await start(app, { id: hall, classId: 'area', name: 'Hall' });
    expect((await alertHeaded('Delete “Hall”?'))?.message).toBe('Undo brings it back.');
    press('Delete');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(true);
    });
    expect(await isDeleted(app, hall)).toBe(true);
  });

  it('deletes nothing when the user cancels, or dismisses the question', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: '' });
    const onDone = await start(app, { id: hall, classId: 'area', name: '' });
    await alertHeaded('Delete “Unnamed”?');
    press('Cancel');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(false);
    });
    expect(await isDeleted(app, hall)).toBe(false);
    // A dismissal after the answer changes nothing.
    (alerts.at(-1) as { onDidDismiss?: () => void } | undefined)?.onDidDismiss?.();
  });

  it('says how many records inside go with it', async () => {
    const app = await testApp();
    const rack = await app.save('controller', { name: 'Rack' });
    for (const name of ['Slot 1', 'Slot 2']) {
      const draft = app.repository.newDraft(app.project, 'card');
      await app.repository.saveChild(
        { ...draft, data: { ...draft.data, name } },
        { recordId: rack, path: 'cards' },
      );
    }
    const onDone = await start(app, { id: rack, classId: 'controller', name: 'Rack' });
    expect((await alertHeaded('Delete “Rack”?'))?.message).toBe(
      'Its 2 records inside go with it. Undo brings them back.',
    );
    press('Delete');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(true);
    });
  });

  it('moves the links to another record of the class, then deletes', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: 'Hall' });
    const annex = await app.save('area', { name: 'Annex' });
    const panel = await app.save('panel', { name: 'MCC', area: [hall] });
    const onDone = await start(app, { id: hall, classId: 'area', name: 'Hall' });
    const blocked = await alertHeaded('“Hall” is linked from other records');
    expect(blocked?.message).toContain('MCC › Area');
    expect(buttonTexts()).toEqual(['Move to another Area', 'Clear the links', 'Cancel']);
    press('Move to another Area');
    const pick = await alertHeaded('Move the links to');
    expect(pick?.inputs?.map((input) => input.label)).toEqual(['Annex']);
    press('Move', annex);
    await alertHeaded('Delete “Hall”?');
    press('Delete');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(true);
    });
    expect((await app.repository.get(panel))?.data['area']).toEqual([annex]);
  });

  it('stops when no record is picked to move the links to', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: 'Hall' });
    await app.save('area', { name: 'Annex' });
    await app.save('panel', { name: 'MCC', area: [hall] });
    const onDone = await start(app, { id: hall, classId: 'area', name: 'Hall' });
    await alertHeaded('“Hall” is linked from other records');
    press('Move to another Area');
    await alertHeaded('Move the links to');
    press('Cancel');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(false);
    });
  });

  it('only offers to clear links to a record inside, then deletes', async () => {
    const app = await testApp();
    const rack = await app.save('controller', { name: 'Rack' });
    const draft = app.repository.newDraft(app.project, 'card');
    await app.repository.saveChild(
      {
        ...draft,
        data: {
          ...draft.data,
          name: 'Slot 1',
          type: 'network',
          ports: [{ id: 'n1', number: '1', networkId: '', params: {} }],
        },
      },
      { recordId: rack, path: 'cards' },
    );
    const sw = await app.save('networkSwitch', {
      name: 'SW1',
      switchPorts: [{ id: 's1', number: '1', link: { recordId: draft.id, portId: 'n1' } }],
    });
    const onDone = await start(app, { id: rack, classId: 'controller', name: 'Rack' });
    await alertHeaded('“Rack” is linked from other records');
    expect(buttonTexts()).toEqual(['Clear the links', 'Cancel']);
    press('Clear the links');
    await alertHeaded('Delete “Rack”?');
    press('Delete');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(true);
    });
    const ports = (await app.repository.get(sw))?.data['switchPorts'] as { link?: unknown }[];
    expect(ports[0]?.link).toBeUndefined();
  });

  it('says why when the links cannot be changed', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: 'Hall' });
    await app.save('panel', { name: 'MCC', area: [hall] });
    vi.spyOn(app.repository, 'reassign').mockResolvedValue({
      ok: false,
      errors: [{ path: 'area', message: 'Area is wrong' }],
      warnings: [],
    });
    const onDone = await start(app, { id: hall, classId: 'area', name: 'Hall' });
    await alertHeaded('“Hall” is linked from other records');
    press('Clear the links');
    expect((await alertHeaded('The links could not be changed'))?.message).toBe('Area is wrong');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(false);
    });
  });

  it('says why when the delete is refused at the last moment', async () => {
    const app = await testApp();
    const hall = await app.save('area', { name: 'Hall' });
    const blocker = {
      recordId: 'p',
      classId: 'panel',
      recordName: 'MCC',
      fromPath: 'area',
    } as unknown as Reference;
    vi.spyOn(app.repository, 'delete').mockResolvedValue({
      ok: false,
      preview: { deleted: [], blockers: [blocker], unlisted: [] },
    });
    const onDone = await start(app, { id: hall, classId: 'area', name: 'Hall' });
    await alertHeaded('Delete “Hall”?');
    press('Delete');
    expect((await alertHeaded('“Hall” could not be deleted'))?.message).toBe('MCC › Area');
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith(false);
    });
  });
});

describe('blockerText', () => {
  it('writes a blocker as record and field label, or path when the field is unknown', () => {
    const reference = {
      recordId: 'x',
      classId: 'networkSwitch',
      recordName: '',
      fromPath: 'nowhere',
      blocksDelete: true,
    } as unknown as Reference;
    expect(blockerText(reference)).toBe('Unnamed › nowhere');
  });
});
