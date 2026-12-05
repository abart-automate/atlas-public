import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { setupIonic } from './ui/index.ts';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root not found in index.html');
}

setupIonic();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
