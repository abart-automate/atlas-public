import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the service worker that precaches the app shell for offline use. A failed
 * registration (e.g. a browser without service-worker support) is reported as a warning rather
 * than an uncaught error: the app still works online, just not offline.
 *
 * The "Update available" prompt is added to this registration in Phase 0 task B4.
 */
export function registerServiceWorker(): void {
  void registerSW({
    immediate: true,
    onRegisterError(error: unknown) {
      console.warn('Service worker registration failed; offline use is unavailable.', error);
    },
  });
}
