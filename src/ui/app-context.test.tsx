// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { AtlasDatabase } from '../persistence/database.ts';
import { AppProvider, openApp, openFailureMessage, useApp } from './app-context.tsx';
import { FirstRunGate } from './first-run.tsx';

afterEach(cleanup);

let n = 0;
const freshDatabase = () => new AtlasDatabase(`app-context-${String(++n)}`);

function ShowDevice() {
  const { session, repository } = useApp();
  return <p>{`device ${session.deviceId} ${typeof repository.save}`}</p>;
}

describe('openApp', () => {
  it('opens the database, makes the device ID once and keeps it', async () => {
    const db = freshDatabase();
    const first = await openApp(db);
    expect(first.session.deviceId).not.toBe('');
    expect(first.session.userName).toBe('');
    db.close();
    const again = await openApp(new AtlasDatabase(db.name));
    expect(again.session.deviceId).toBe(first.session.deviceId);
  });
});

describe('AppProvider', () => {
  it('renders its children with the services once open', async () => {
    const services = await openApp(freshDatabase());
    render(
      <AppProvider open={() => Promise.resolve(services)}>
        <ShowDevice />
      </AppProvider>,
    );
    expect(await screen.findByText(`device ${services.session.deviceId} function`)).toBeTruthy();
  });

  it('shows why when the data cannot be opened, and renders no children', async () => {
    render(
      <AppProvider open={() => Promise.reject(new Dexie.VersionError('newer'))}>
        <ShowDevice />
      </AppProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(/newer version/);
    expect(screen.queryByText(/device/)).toBeNull();
  });

  it('asks for a name until one is stored; the renewed session stamps later saves', async () => {
    const services = await openApp(freshDatabase());
    function NameButton() {
      const { setUserName } = useApp();
      return (
        <button
          onClick={() => {
            void setUserName('  Ann Tech ');
          }}
        >
          name
        </button>
      );
    }
    function Stamp() {
      const { session, repository } = useApp();
      return <p>{`by ${session.userName} ${String(repository instanceof Object)}`}</p>;
    }
    render(
      <AppProvider open={() => Promise.resolve(services)}>
        <NameButton />
        <FirstRunGate>
          <Stamp />
        </FirstRunGate>
      </AppProvider>,
    );
    expect((await screen.findAllByText('Welcome')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^by /)).toBeNull();
    fireEvent.click(screen.getByText('name'));
    expect(await screen.findByText('by Ann Tech true')).toBeTruthy();
    const reopened = await openApp(new AtlasDatabase(services.db.name));
    expect(reopened.session.userName).toBe('Ann Tech');
  });

  it('refuses useApp outside the provider', () => {
    expect(() => render(<ShowDevice />)).toThrow('outside AppProvider');
  });
});

describe('openFailureMessage', () => {
  it('explains each kind of failure in plain words', () => {
    expect(openFailureMessage(new Dexie.VersionError('x'))).toMatch(/newer version/);
    const wrapped = new Dexie.OpenFailedError('x', new Dexie.VersionError('y'));
    expect(openFailureMessage(wrapped)).toMatch(/newer version/);
    expect(openFailureMessage(new Dexie.MissingAPIError('x'))).toMatch(/private window/);
    expect(openFailureMessage(new Error('disk'))).toMatch(/Error: disk.*nothing has been deleted/);
    expect(openFailureMessage('odd')).toMatch(/\(odd\)/);
  });
});
