/**
 * Hidden routes for the Phase 0 device spikes: `#/spike/` lists them and `#/spike/<name>` opens
 * one. A hash route needs no router and works under any base path.
 *
 * @packageDocumentation
 */
import { useSyncExternalStore } from 'react';

/** Hash prefix of every spike route. */
const SPIKE_HASH = '#/spike';

/** The hash that opens spike `name`, or the spike list when `name` is omitted. */
export function spikeHref(name = ''): string {
  return `${SPIKE_HASH}/${name}`;
}

/**
 * Reads a location hash. Returns the spike name, `''` for the spike list, or `undefined` when
 * the hash is not a spike route (the normal app).
 */
export function parseSpikeRoute(hash: string): string | undefined {
  if (hash !== SPIKE_HASH && !hash.startsWith(`${SPIKE_HASH}/`)) return undefined;
  return hash.slice(SPIKE_HASH.length).replace(/^\/+|\/+$/g, '');
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

/** The spike route of the current page, kept up to date as the hash changes. */
export function useSpikeRoute(): string | undefined {
  return useSyncExternalStore(subscribe, () => parseSpikeRoute(window.location.hash));
}
