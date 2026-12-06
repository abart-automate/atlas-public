import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { AtlasDatabase, DATABASE_NAME } from './database.ts';
import { loadSession, saveUserName, SESSION_SETTING_KEYS } from './session.ts';

/** A database on `factory`, so a second one reopens the same data like an app restart. */
const databaseOn = (factory: IDBFactory) =>
  new AtlasDatabase(DATABASE_NAME, { indexedDB: factory, IDBKeyRange });

describe('loadSession', () => {
  it('generates the device ID once and keeps it across restarts', async () => {
    const factory = new IDBFactory();
    let made = 0;
    const newDeviceId = () => `device-${String(++made)}`;
    const first = await loadSession(databaseOn(factory), { newDeviceId });
    const again = await loadSession(databaseOn(factory), { newDeviceId });
    expect(first.deviceId).toBe('device-1');
    expect(again.deviceId).toBe('device-1');
    expect(made).toBe(1);
  });

  it('agrees on one device ID when two tabs open at once', async () => {
    const factory = new IDBFactory();
    let made = 0;
    const newDeviceId = () => `device-${String(++made)}`;
    const [a, b] = await Promise.all([
      loadSession(databaseOn(factory), { newDeviceId }),
      loadSession(databaseOn(factory), { newDeviceId }),
    ]);
    expect(a.deviceId).toBe(b.deviceId);
  });

  it('makes a random device ID and UUIDv7 record IDs by default', async () => {
    const session = await loadSession(databaseOn(new IDBFactory()));
    expect(session.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(Date.parse(session.now())).not.toBeNaN();
  });

  it('replaces a damaged stored device ID', async () => {
    const db = databaseOn(new IDBFactory());
    await db.settings.put({ key: SESSION_SETTING_KEYS.deviceId, value: 42 });
    expect((await loadSession(db, { newDeviceId: () => 'fresh' })).deviceId).toBe('fresh');
  });

  it('uses the injected clock and ID source', async () => {
    const ids = ['id-1', 'id-2'];
    const session = await loadSession(databaseOn(new IDBFactory()), {
      clock: () => new Date('2026-12-05T10:00:00Z'),
      newId: () => ids.shift() ?? 'none',
    });
    expect(session.now()).toBe('2026-12-05T10:00:00.000Z');
    expect([session.newId(), session.newId()]).toEqual(['id-1', 'id-2']);
  });
});

describe('saveUserName', () => {
  it('starts empty, then stores the trimmed name for later sessions', async () => {
    const factory = new IDBFactory();
    const session = await loadSession(databaseOn(factory));
    expect(session.userName).toBe('');
    const named = await saveUserName(databaseOn(factory), session, '  Sam Lee ');
    expect(named.userName).toBe('Sam Lee');
    expect(named.deviceId).toBe(session.deviceId);
    expect((await loadSession(databaseOn(factory))).userName).toBe('Sam Lee');
  });

  it('refuses a blank name', async () => {
    const db = databaseOn(new IDBFactory());
    const session = await loadSession(db);
    await expect(saveUserName(db, session, '   ')).rejects.toThrow('cannot be blank');
  });
});
