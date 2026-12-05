/**
 * Storage persistence and quota. Without persistence the browser may delete the app's data
 * (records, photos) when the device runs low on space; with it, data is kept until the user
 * deletes it. Settings shows how much space is used.
 *
 * Each function takes the storage manager as a parameter so tests can pass a fake; the app
 * leaves it out to use the browser's.
 *
 * @packageDocumentation
 */

/** The parts of the browser's `StorageManager` this module uses. */
export type StorageApi = Pick<StorageManager, 'persist' | 'persisted' | 'estimate'>;

/**
 * Outcome of asking for persistent storage: granted (now or earlier), refused by the browser,
 * or not possible because the browser lacks the API.
 */
export type PersistenceStatus = 'persisted' | 'denied' | 'unsupported';

/** Storage figures for Settings. */
export interface StorageEstimate {
  /** Bytes the app uses, as the browser reports it (often rounded or padded). */
  usage: number;
  /** Bytes the app may use in total. */
  quota: number;
  /** Whether the browser has agreed not to evict the app's data. */
  persisted: boolean;
}

/** The browser's storage manager, or `undefined` where it does not exist (old browsers, tests). */
function browserStorage(): StorageApi | undefined {
  // Both are typed as always present, but are missing in some browsers and in Node.
  const nav = globalThis.navigator as Navigator | undefined;
  return nav !== undefined && 'storage' in nav ? nav.storage : undefined;
}

/**
 * Asks the browser to keep the app's data when space runs low. Called at every launch until it
 * is granted, so the first run asks and a browser that refused at first (Chrome weighs how
 * much the app is used) can still grant it later. Never throws: a failure counts as refused.
 */
export async function requestPersistentStorage(
  storage: StorageApi | undefined = browserStorage(),
): Promise<PersistenceStatus> {
  if (storage === undefined) return 'unsupported';
  try {
    if (await storage.persisted()) return 'persisted';
    return (await storage.persist()) ? 'persisted' : 'denied';
  } catch {
    return 'denied';
  }
}

/**
 * Reads usage, quota and persistence for Settings. Returns `undefined` if the browser cannot
 * report them.
 */
export async function estimate(
  storage: StorageApi | undefined = browserStorage(),
): Promise<StorageEstimate | undefined> {
  if (storage === undefined) return undefined;
  try {
    const [{ usage, quota }, persisted] = await Promise.all([
      storage.estimate(),
      storage.persisted(),
    ]);
    if (usage === undefined || quota === undefined) return undefined;
    return { usage, quota, persisted };
  } catch {
    return undefined;
  }
}
