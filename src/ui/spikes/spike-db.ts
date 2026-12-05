/**
 * A throwaway IndexedDB database for the device spikes, separate from the app's data so it can
 * be deleted without touching anything else. Raw IndexedDB keeps the spikes free of the
 * persistence layer, which does not exist yet.
 *
 * @packageDocumentation
 */

/** Database name; clearing site data or {@link deleteSpikeDatabase} removes it. */
const DB_NAME = 'atlas-spikes';

/** Object stores, one per kind of spike data. Append only: the position sets the DB version. */
export const SPIKE_STORES = [
  'captures',
  'quota',
  'quota-meta',
  'export-media',
  'export-staging',
] as const;

/** Name of one spike object store. */
export type SpikeStore = (typeof SPIKE_STORES)[number];

/** Wraps an IndexedDB request in a promise. */
function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

let opening: Promise<IDBDatabase> | undefined;

/** Opens the spike database, creating any store that is missing. */
function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    // Each added store bumps the version, so the upgrade below creates it.
    const request = indexedDB.open(DB_NAME, SPIKE_STORES.length);
    request.onupgradeneeded = () => {
      for (const store of SPIKE_STORES) {
        if (!request.result.objectStoreNames.contains(store)) {
          request.result.createObjectStore(store);
        }
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      opening = undefined;
      reject(request.error ?? new Error('Cannot open the spike database'));
    };
  });
  return opening;
}

/** Runs one request in its own transaction and resolves once the transaction has committed. */
async function inTransaction<T>(
  store: SpikeStore,
  mode: IDBTransactionMode,
  run: (objectStore: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  const transaction = db.transaction(store, mode);
  const result = done(run(transaction.objectStore(store)));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onabort = transaction.onerror = () => {
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    };
  });
  return result;
}

/** Writes `value` under `key` and resolves once it is committed. */
export async function putValue(store: SpikeStore, key: IDBValidKey, value: unknown): Promise<void> {
  await inTransaction(store, 'readwrite', (objectStore) => objectStore.put(value, key));
}

/** Reads the value under `key`, or `undefined`. */
export function getValue(store: SpikeStore, key: IDBValidKey): Promise<unknown> {
  return inTransaction(store, 'readonly', (objectStore) => objectStore.get(key));
}

/** All values in `store`, in key order. Avoid on stores of large blobs: it loads them all. */
export function getAllValues(store: SpikeStore): Promise<unknown[]> {
  return inTransaction(store, 'readonly', (objectStore) => objectStore.getAll());
}

/** Number of entries in `store`. */
export function countValues(store: SpikeStore): Promise<number> {
  return inTransaction(store, 'readonly', (objectStore) => objectStore.count());
}

/** All keys in `store`, in key order. */
export function listKeys(store: SpikeStore): Promise<IDBValidKey[]> {
  return inTransaction(store, 'readonly', (objectStore) => objectStore.getAllKeys());
}

/** Deletes every entry in `store`. */
export async function clearStore(store: SpikeStore): Promise<void> {
  await inTransaction(store, 'readwrite', (objectStore) => objectStore.clear());
}
