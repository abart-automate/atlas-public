import { AppShell, openApp, SpikeHost, useSpikeRoute } from './ui/index.ts';

/**
 * Root component and composition root: wires the layers together. Renders the app shell, or a
 * device spike page when the URL hash is `#/spike/…` (the spikes use databases of their own).
 */
export function App() {
  const spike = useSpikeRoute();
  return spike === undefined ? <AppShell open={openApp} /> : <SpikeHost name={spike} />;
}
