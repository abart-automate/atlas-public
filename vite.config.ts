import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** Minimum coverage (%) required of each gated layer, per CLAUDE.md › Code standards. */
const COVERAGE_GATE = { lines: 90, functions: 90, branches: 90, statements: 90 };

/**
 * Vite and Vitest configuration. Base path and PWA plugin are added in Phase 0 tasks B1–B3.
 * Coverage is always on, so `npm test` (`vitest run`) enforces the 90% gate on src/domain and
 * src/persistence.
 */
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      enabled: true,
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/__fixtures__/**', 'src/main.tsx'],
      reporter: ['text-summary', 'html'],
      thresholds: {
        'src/domain/**': COVERAGE_GATE,
        'src/persistence/**': COVERAGE_GATE,
      },
    },
  },
});
