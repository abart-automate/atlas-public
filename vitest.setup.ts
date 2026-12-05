/**
 * Vitest setup, run before every test file. Installs an in-memory IndexedDB (fake-indexeddb)
 * as the global `indexedDB`, so persistence tests run in Node without a browser.
 *
 * @packageDocumentation
 */
import 'fake-indexeddb/auto';
