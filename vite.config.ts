import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolveBasePath } from './scripts/base-path.ts';
import { hasLowerDriveLetter } from './scripts/drive-letter.ts';

// Vitest started from a lower-case Windows drive letter loads itself twice and every suite fails
// with "reading 'config'" (see scripts/drive-letter.ts). `npm test` avoids it; say so plainly here.
if (process.env.VITEST !== undefined && hasLowerDriveLetter(process.cwd())) {
  throw new Error(
    `Vitest was started from "${process.cwd()}", whose drive letter is lower case. ` +
      'Run `npm test` (it fixes the case), or start from the upper-case path.',
  );
}

/** Minimum coverage (%) required of each gated layer (src/domain, src/persistence). */
const COVERAGE_GATE = { lines: 90, functions: 90, branches: 90, statements: 90 };

/**
 * Largest file the service worker precaches. Workbox's default (2 MiB) would silently leave a
 * growing app bundle out of the offline cache; a file over this limit fails the build instead.
 */
const PRECACHE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * URL path the app is served under, from `VITE_BASE` (e.g. `/atlas-public/` on GitHub Pages).
 * Used for asset URLs and the service worker's URL and scope. The web app manifest
 * takes its start_url and scope from the same value.
 */
const BASE_PATH = resolveBasePath(process.env['VITE_BASE']);

/**
 * Brand colour, sampled from the icon's background (design/icon/source.jpg). Used for the
 * Android title bar (theme_color) and the launch splash (background_color); index.html repeats
 * it in <meta name="theme-color">.
 */
const BRAND_COLOR = '#293b49';

/**
 * Vite and Vitest configuration.
 * Coverage is always on, so `npm test` (`vitest run`) enforces the 90% gate on src/domain and
 * src/persistence.
 */
export default defineConfig({
  base: BASE_PATH,
  plugins: [
    react(),
    VitePWA({
      // A new worker waits until the user accepts "Update available", so an update
      // never reloads the app in the middle of an edit.
      registerType: 'prompt',
      includeManifestIcons: false,
      base: BASE_PATH,
      scope: BASE_PATH,
      // Registered from src/pwa/register-service-worker.ts, with error handling.
      injectRegister: false,
      // Web app manifest. start_url, scope and id follow BASE_PATH so installs work under any
      // base path; icon paths are relative to the manifest, which is served from BASE_PATH.
      manifest: {
        id: BASE_PATH,
        name: 'Controls Atlas',
        short_name: 'Atlas',
        description: 'Record industrial controls equipment in the field, offline.',
        start_url: BASE_PATH,
        scope: BASE_PATH,
        display: 'standalone',
        theme_color: BRAND_COLOR,
        background_color: BRAND_COLOR,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache the whole app shell so it launches with no network.
        // The plugin adds the manifest itself; icons come from these patterns (see
        // includeManifestIcons below), so nothing is listed, or downloaded, twice.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        maximumFileSizeToCacheInBytes: PRECACHE_MAX_BYTES,
        // Offline fallback: any navigation is answered with the cached shell. The app uses hash
        // routes, so index.html serves every screen.
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    // Ionic's components come from @lit/react, whose Node build (picked under Vitest) never sets
    // properties or listens for events, so jsdom tests use its browser build.
    alias: [
      {
        find: /^@lit\/react$/,
        replacement: fileURLToPath(new URL('./node_modules/@lit/react/index.js', import.meta.url)),
      },
    ],
    server: { deps: { inline: ['@ionic/react', '@stencil/react-output-target'] } },
    coverage: {
      enabled: true,
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/__fixtures__/**', 'src/main.tsx'],
      reporter: ['text-summary', 'html'],
      thresholds: {
        'src/domain/**': COVERAGE_GATE,
        'src/persistence/**': COVERAGE_GATE,
        'src/io/**': COVERAGE_GATE,
      },
    },
  },
});
