import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { registerServiceWorker, requestPersistentStorage } from './pwa/index.ts';
import { setupIonic } from './ui/index.ts';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root not found in index.html');
}

setupIonic();
registerServiceWorker();
// Keep the app's data when the device runs low on space; Settings shows the outcome.
void requestPersistentStorage();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
