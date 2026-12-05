import { AppShell } from './ui/index.ts';

/**
 * Root component and composition root: wires the layers together. For now it renders only the
 * UI shell.
 */
export function App() {
  return <AppShell />;
}
