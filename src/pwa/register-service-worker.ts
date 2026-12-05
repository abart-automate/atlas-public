import { registerSW } from 'virtual:pwa-register';
import { updatePrompt } from './update-prompt.ts';

/**
 * Registers the service worker that precaches the app shell for offline use. When a new version
 * has installed and is waiting, {@link updatePrompt} is told so the user can reload into it.
 *
 * A failed registration (e.g. a browser without service-worker support) is reported as a warning
 * rather than an uncaught error: the app still works online, just not offline.
 */
export function registerServiceWorker(): void {
  const updateServiceWorker = registerSW({
    immediate: true,
    onNeedRefresh() {
      // Activates the waiting worker, then reloads the page once it takes control.
      updatePrompt.updateReady(() => updateServiceWorker(true));
    },
    onRegisterError(error: unknown) {
      console.warn('Service worker registration failed; offline use is unavailable.', error);
    },
  });
}
