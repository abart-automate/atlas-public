/**
 * Offline: once the service worker has precached the app shell, the app launches with no
 * network. Install and offline launch on real iPhones and Android phones are checked by hand.
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';
import { enterProject } from './app.ts';

test('app shell launches offline after the first visit', async ({
  page,
  context,
  browserName,
  baseURL,
}) => {
  test.skip(
    browserName === 'webkit',
    'Playwright WebKit does not run service workers; iOS offline is checked on a real iPhone.',
  );

  await enterProject(page);
  // Wait until the service worker is active, i.e. the app shell is precached. In prompt mode the
  // worker does not claim the page that installed it, so it controls the next load instead.
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  // The worker controls exactly the app's base path (VITE_BASE), not the whole origin.
  expect(scope).toBe(baseURL);
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Hierarchy' })).toBeVisible();

  // A deep link that was never visited still gets the shell (offline navigation fallback).
  await page.goto('./some/unknown/path');
  await expect(page.getByRole('tab', { name: 'Hierarchy' })).toBeVisible();
});
