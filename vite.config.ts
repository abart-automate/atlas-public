import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Vite configuration. Base path and PWA plugin are added in Phase 0 tasks B1–B3. */
export default defineConfig({
  plugins: [react()],
});
