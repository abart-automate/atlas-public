// @vitest-environment jsdom
/**
 * The schema-driven regression test (UI half, Phase 5 B10): a class the UI has never seen, with a
 * field of each simple type, a group and a table, renders, validates and saves through the real
 * form and repository, with no UI change. The domain and persistence halves
 * (`src/domain/schema-driven.test.ts`, `src/persistence/schema-driven.test.ts`) cover validation,
 * export, completion, storage, summaries and roll-ups for every field type.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLASSES,
  createClassRegistry,
  defineClass,
  MIGRATIONS,
  nest,
  type ClassDefinition,
} from '../domain/index.ts';
import { RecordRepository } from '../persistence/record-repository.ts';
import { closeModals } from './__fixtures__/field-test.tsx';
import { renderInProject, testApp } from './__fixtures__/test-app.tsx';
import { NewRecordPage } from './form/new-record-page.tsx';
import { RecordPage } from './form/record-page.tsx';

afterEach(async () => {
  await closeModals();
  cleanup();
  document.body.replaceChildren();
});

const optional = { required: false, hidden: false } as const;

/** A class no UI code names: one field of each simple type, a group and a table. */
const gadget: ClassDefinition = defineClass({
  id: 'gadget',
  label: 'Gadget',
  version: 1,
  parts: [
    { ...optional, id: 'name', type: 'text', label: 'Name', required: true },
    { ...optional, id: 'address', type: 'text', label: 'Address', format: 'ipv4' },
    { ...optional, id: 'remarks', type: 'longText', label: 'Remarks' },
    { ...optional, id: 'rating', type: 'number', label: 'Rating', unit: 'V' },
    {
      ...optional,
      id: 'mode',
      type: 'enum',
      label: 'Mode',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'manual', label: 'Manual' },
      ],
    },
    { ...optional, id: 'spare', type: 'boolean', label: 'Spare' },
    nest('nameplate', 'Nameplate', [
      { ...optional, id: 'amps', type: 'number', label: 'Amps', unit: 'A' },
    ]),
    {
      ...optional,
      id: 'loops',
      type: 'table',
      label: 'Loops',
      columns: [{ ...optional, id: 'tag', type: 'text', label: 'Tag' }],
    },
  ],
});

/** The app with `gadget` added to the shipped classes. */
async function appWithGadget() {
  const app = await testApp();
  const classes = createClassRegistry([...CLASSES.all, gadget]);
  const { db, session } = app.services;
  const repository = new RecordRepository({ db, session, classes, migrations: MIGRATIONS });
  return { ...app, services: { ...app.services, repository }, repository };
}

/** The Ionic element `tag` whose `label` property is `label` (Ionic keeps it off the DOM). */
function labelled(tag: string, label: string, within: ParentNode = document): Element {
  const found = Array.from(within.querySelectorAll(tag)).find(
    (element) => (element as unknown as { label?: unknown }).label === label,
  );
  if (found === undefined) throw new Error(`no ${tag} labelled ${label}`);
  return found;
}

/** Fires an Ionic event on `element`. */
function fireOn(element: Element, name: string, detail: unknown) {
  act(() => {
    element.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  });
}

/** Types `text` into `element` (an ion-input or ion-textarea) and leaves it. */
function typeText(element: Element, text: string) {
  fireOn(element, 'ionInput', { value: text });
  fireOn(element, 'ionBlur', {});
}

/** Taps the ion-button reading `text`. */
function tap(text: string) {
  const button = Array.from(document.querySelectorAll('ion-button')).find(
    (element) => element.textContent === text,
  );
  if (button === undefined) throw new Error(`no ${text} button`);
  act(() => {
    fireEvent.click(button);
  });
}

describe('a class the UI has never seen', () => {
  it('renders, validates and saves through the real form and repository', async () => {
    const app = await appWithGadget();
    renderInProject(
      app.services,
      `/p/${app.project}/hierarchy/new/gadget`,
      '/p/:projectId/hierarchy/new/:classId',
      <NewRecordPage />,
      [{ pattern: '/p/:projectId/hierarchy/r/:recordId', page: <RecordPage /> }],
    );

    // Renders: one section for the loose fields, one for the group, each field by its type.
    expect(await screen.findByText('New Gadget')).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelectorAll('ion-accordion')).toHaveLength(2);
    });
    expect(screen.getByText('0% complete')).toBeTruthy();

    typeText(labelled('ion-input', 'Name *'), 'G-1');
    typeText(labelled('ion-input', 'Address'), '999');
    typeText(labelled('ion-textarea', 'Remarks'), 'Spare unit');
    typeText(labelled('ion-input', 'Rating'), '24');
    fireOn(labelled('ion-select', 'Mode'), 'ionChange', { value: 'auto' });
    fireOn(document.querySelector('ion-toggle') as Element, 'ionChange', { checked: true });
    typeText(labelled('ion-input', 'Amps'), '5');
    tap('Add');
    await screen.findByText('Done');
    typeText(labelled('ion-input', 'Tag', document.querySelector('ion-modal') as Element), 'L1');
    tap('Done');
    expect(screen.getByText('100% complete')).toBeTruthy();

    // Saves: the record screen replaces the draft, and the store holds every value.
    tap('Save');
    expect(await screen.findByText('G-1')).toBeTruthy();
    const [stored] = await app.repository.list(app.project, 'gadget');
    const loops = stored?.data['loops'] as { id: string }[];
    expect(stored?.data).toEqual({
      name: 'G-1',
      address: '999',
      remarks: 'Spare unit',
      rating: { value: 24 },
      mode: 'auto',
      spare: true,
      nameplate: { amps: { value: 5 } },
      loops: [{ id: loops[0]?.id, tag: 'L1' }],
    });

    // Validates: the address's format warning shows under it on the record screen.
    expect(await screen.findByText('Not a valid IPv4 address')).toBeTruthy();
  });
});
