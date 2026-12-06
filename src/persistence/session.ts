/**
 * The session context every write is stamped with: who (user name), on which install (device ID),
 * when (clock) and with which new IDs. Injected into the repository so tests can fix time and IDs.
 *
 * @packageDocumentation
 */
import { uuidv7 } from 'uuidv7';
import type { AtlasDatabase } from './database.ts';

/** Settings keys the session reads and writes. */
export const SESSION_SETTING_KEYS = { deviceId: 'deviceId', userName: 'userName' } as const;

/** Who is writing, where and when. */
export interface Session {
  /** Random ID of this install, generated once and kept. */
  readonly deviceId: string;
  /** The name the user gave at first run; empty until then. */
  readonly userName: string;
  /** The current time as an ISO 8601 string. */
  now(): string;
  /** A new record or row ID (UUIDv7, so IDs sort by creation time). */
  newId(): string;
}

/** Where a session gets time and IDs. Tests replace these; the defaults are the real ones. */
export interface SessionSources {
  readonly clock?: () => Date;
  readonly newId?: () => string;
  /** Makes the device ID, the first time only. */
  readonly newDeviceId?: () => string;
}

/**
 * Loads the session: reads the stored device ID, generating and storing one on first use (in one
 * transaction, so two tabs opening at once still agree), and the stored user name.
 */
export async function loadSession(
  db: AtlasDatabase,
  sources: SessionSources = {},
): Promise<Session> {
  const {
    clock = () => new Date(),
    newId = uuidv7,
    newDeviceId = () => crypto.randomUUID(),
  } = sources;
  const { deviceId, userName } = await db.transaction('rw', db.settings, async () => {
    const [storedDevice, storedName] = await db.settings.bulkGet([
      SESSION_SETTING_KEYS.deviceId,
      SESSION_SETTING_KEYS.userName,
    ]);
    const stored = storedDevice?.value;
    let device = typeof stored === 'string' ? stored : '';
    if (device === '') {
      device = newDeviceId();
      await db.settings.put({ key: SESSION_SETTING_KEYS.deviceId, value: device });
    }
    const name = storedName?.value;
    return { deviceId: device, userName: typeof name === 'string' ? name : '' };
  });
  return { deviceId, userName, now: () => clock().toISOString(), newId };
}

/**
 * Stores the user's name, trimmed, and returns the session with it. A blank name is refused, since
 * every change is stamped with it.
 */
export async function saveUserName(
  db: AtlasDatabase,
  session: Session,
  name: string,
): Promise<Session> {
  const trimmed = name.trim();
  if (trimmed === '') throw new Error('The user name cannot be blank');
  await db.settings.put({ key: SESSION_SETTING_KEYS.userName, value: trimmed });
  return { ...session, userName: trimmed };
}
