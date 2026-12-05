/**
 * Smoke tests for the test environment itself: the fake IndexedDB from vitest.setup.ts works
 * and fast-check runs properties. If these fail, every persistence or merge test is suspect.
 *
 * @packageDocumentation
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

/** Opens a fresh database with one object store, resolving once it is ready. */
function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('items', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('indexedDB.open failed'));
    };
  });
}

/** Wraps an IDBRequest in a promise. */
function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

describe('test environment', () => {
  it('provides a working in-memory IndexedDB', async () => {
    const db = await openDatabase('test-environment');
    const record = { id: 'a', name: 'Panel 1' };
    await requestResult(db.transaction('items', 'readwrite').objectStore('items').put(record));
    const stored = await requestResult<unknown>(
      db.transaction('items', 'readonly').objectStore('items').get('a'),
    );
    expect(stored).toEqual(record);
    db.close();
  });

  it('runs fast-check properties', () => {
    fc.assert(
      fc.property(fc.array(fc.integer()), (values) => {
        expect([...values].reverse().reverse()).toEqual(values);
      }),
    );
  });
});
