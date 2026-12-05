import { defineConfig, devices } from '@playwright/test';

/**
 * Port `vite preview` serves the test build on. Not the default 4173, so a preview someone
 * started by hand (possibly with another base path) is never mistaken for the test server.
 */
const PREVIEW_PORT = 4180;

/**
 * Base path the test build is served under. Deliberately not `/`: production runs under
 * `/<repo>/` on GitHub Pages, so any hard-coded root path fails here first.
 */
const E2E_BASE_PATH = '/atlas-e2e/';

/** Address of the app under test; tests navigate relative to it (`page.goto('./')`). */
const APP_URL = `http://localhost:${String(PREVIEW_PORT)}${E2E_BASE_PATH}`;

/**
 * Playwright configuration. Tests run against the production build (`vite preview`), the
 * closest local match to what technicians install. Projects cover desktop WebKit and Chromium
 * plus emulated target phones: iPhone 13 (oldest supported iPhone, WebKit) and Pixel 8
 * (about three years old, Chromium).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 2 : 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP_URL,
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'iphone', use: { ...devices['iPhone 13'] } },
    { name: 'pixel', use: { ...devices['Pixel 8'] } },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${String(PREVIEW_PORT)} --strictPort`,
    url: APP_URL,
    env: { VITE_BASE: E2E_BASE_PATH },
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
