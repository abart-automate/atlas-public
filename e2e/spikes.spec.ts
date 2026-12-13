/**
 * Hidden device-spike routes: the list, a spike page, an unknown name, the link from the More page
 * and the way back to it. The spikes' measurements need real phones and are not tested here.
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';
import { enterProject, openRoute } from './app.ts';

test('spike list opens a spike page', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/');
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.getByText('Camera resolution').click();
  await expect(page).toHaveURL(/#\/spike\/camera-resolution$/);
  await expect(page.getByRole('button', { name: 'Take photo with phone camera' })).toBeVisible();
  const input = page.locator('input[type="file"]');
  await expect(input).toHaveAttribute('capture', 'environment');
  await expect(input).toHaveAttribute('accept', 'image/*');
  expect(errors).toEqual([]);
});

test('unknown spike links back to the list', async ({ page }) => {
  await page.goto('./#/spike/no-such-spike');
  await expect(page.getByText('No spike is called “no-such-spike”.')).toBeVisible();
  await page.getByRole('link', { name: 'See all spikes' }).click();
  await expect(page.getByText('Camera resolution')).toBeVisible();
});

test('leaving the spike route returns to the app', async ({ page }) => {
  await enterProject(page);
  await openRoute(page, './#/spike/');
  await page.getByRole('link', { name: '‹ App' }).click();
  await expect(page.getByRole('tab', { name: 'Hierarchy' })).toBeVisible();
});

test('the More page links to the spike list (installed app)', async ({ page }) => {
  await enterProject(page);
  await page.getByRole('tab', { name: 'More' }).click();
  await page.getByText('Device checks').click();
  await expect(page).toHaveURL(/#\/spike\/$/);
  await expect(page.getByText('Media (Phase 3 check)')).toBeVisible();
});

test('every spike in the list opens without errors', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/');
  const links = page.locator('ion-item');
  await expect(links).toHaveCount(11);
  const hrefs = await links.evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  for (const href of hrefs) {
    await page.goto(`./${href ?? ''}`);
    await expect(page.getByRole('heading', { name: /^Results/ })).toBeVisible();
    await expect(page.getByText(/^No spike is called/)).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('a large export cut short shows where it stopped after a reload', async ({ page }) => {
  await page.goto('./#/spike/large-export');
  await expect(page.getByRole('heading', { name: /^Results/ })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem(
      'controls-atlas-spike-large-export-step',
      JSON.stringify({ step: 'Part 2: file 30 of 103…', at: '2026-12-12T20:00:00.000Z' }),
    );
  });
  await page.reload();
  await expect(page.getByRole('cell', { name: 'interrupted' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Part 2: file 30 of 103…' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('cell', { name: 'interrupted' })).toHaveCount(1);
});
