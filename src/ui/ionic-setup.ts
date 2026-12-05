/**
 * Ionic global setup: the required and recommended Ionic CSS, the OS-following dark palette,
 * and the forced iOS look.
 *
 * @packageDocumentation
 */
import { setupIonicReact } from '@ionic/react';

import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/padding.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';
// Dark colours when the OS is in dark mode (DECISIONS.md › UI: "follows OS theme").
import '@ionic/react/css/palettes/dark.system.css';

/**
 * Configures Ionic before the first render. `mode: 'ios'` gives the native iOS look on every
 * platform, Android included (DECISIONS.md › UI: "Native iOS feel (Ionic iOS mode)").
 */
export function setupIonic(): void {
  setupIonicReact({ mode: 'ios' });
}
