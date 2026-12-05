import { defineConfig, devices } from '@playwright/test';

/** Port `vite preview` serves the production build on during end-to-end tests. */
const PREVIEW_PORT = 4173;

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
    baseURL: `http://localhost:${String(PREVIEW_PORT)}`,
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
    url: `http://localhost:${String(PREVIEW_PORT)}`,
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
