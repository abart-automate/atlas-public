/**
 * UI layer: React + Ionic (iOS mode) screens that render from the schema and know no class by name.
 *
 * @packageDocumentation
 */
export { openApp, useApp, type AppServices } from './app-context.tsx';
export { AppShell } from './app-shell.tsx';
export { setupIonic } from './ionic-setup.ts';
export { SpikeHost } from './spikes/spike-host.tsx';
export { useSpikeRoute } from './spikes/spike-route.ts';
