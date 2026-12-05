import { AppShell, SpikeHost, useSpikeRoute } from './ui/index.ts';

/**
 * Root component and composition root: wires the layers together. Renders the app shell, or a
 * device spike page when the URL hash is `#/spike/…`.
 */
export function App() {
  const spike = useSpikeRoute();
  return spike === undefined ? <AppShell /> : <SpikeHost name={spike} />;
}
