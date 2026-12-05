/**
 * PWA layer: service worker registration, update prompt and storage persistence.
 *
 * @packageDocumentation
 */
export { registerServiceWorker } from './register-service-worker.ts';
export {
  createUpdatePrompt,
  updatePrompt,
  type ApplyUpdate,
  type UpdatePrompt,
  type UpdatePromptListener,
} from './update-prompt.ts';
