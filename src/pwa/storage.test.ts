import { describe, expect, it, vi } from 'vitest';
import { estimate, requestPersistentStorage, type StorageApi } from './storage.ts';

/** A fake storage manager; each method can be overridden. */
function fakeStorage(overrides: Partial<StorageApi> = {}) {
  return {
    persisted: vi.fn(() => Promise.resolve(false)),
    persist: vi.fn(() => Promise.resolve(true)),
    estimate: vi.fn(() => Promise.resolve({ usage: 1024, quota: 1_000_000 })),
    ...overrides,
  };
}

describe('requestPersistentStorage', () => {
  it('asks for persistence when it is not yet granted', async () => {
    const storage = fakeStorage();
    await expect(requestPersistentStorage(storage)).resolves.toBe('persisted');
    expect(storage.persist).toHaveBeenCalledOnce();
  });

  it('does not ask again once granted', async () => {
    const storage = fakeStorage({ persisted: () => Promise.resolve(true) });
    await expect(requestPersistentStorage(storage)).resolves.toBe('persisted');
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('reports a refusal', async () => {
    const storage = fakeStorage({ persist: () => Promise.resolve(false) });
    await expect(requestPersistentStorage(storage)).resolves.toBe('denied');
  });

  it('treats an error as a refusal', async () => {
    const storage = fakeStorage({ persist: () => Promise.reject(new Error('blocked')) });
    await expect(requestPersistentStorage(storage)).resolves.toBe('denied');
  });

  it('reports a browser without the API as unsupported', async () => {
    await expect(requestPersistentStorage(undefined)).resolves.toBe('unsupported');
  });

  it('uses the browser storage manager by default', async () => {
    // Node has no navigator.storage.
    await expect(requestPersistentStorage()).resolves.toBe('unsupported');
  });
});

describe('estimate', () => {
  it('returns usage, quota and persistence', async () => {
    const storage = fakeStorage({ persisted: () => Promise.resolve(true) });
    await expect(estimate(storage)).resolves.toEqual({
      usage: 1024,
      quota: 1_000_000,
      persisted: true,
    });
  });

  it('returns undefined when the browser omits a figure', async () => {
    const storage = fakeStorage({ estimate: () => Promise.resolve({ quota: 1_000_000 }) });
    await expect(estimate(storage)).resolves.toBeUndefined();
  });

  it('returns undefined on an error', async () => {
    const storage = fakeStorage({ estimate: () => Promise.reject(new Error('unavailable')) });
    await expect(estimate(storage)).resolves.toBeUndefined();
  });

  it('returns undefined without the API', async () => {
    await expect(estimate(undefined)).resolves.toBeUndefined();
    await expect(estimate()).resolves.toBeUndefined();
  });
});
