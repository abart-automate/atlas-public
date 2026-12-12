/**
 * Hidden device-spike routes: the list, a spike page, an unknown name, and the way back to the
 * app. The spikes' measurements need real phones and are not tested here.
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';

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
  await page.goto('./#/spike/');
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await expect(page.getByRole('tab', { name: 'Hierarchy' })).toBeVisible();
});

test('every spike in the list opens without errors', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/');
  const links = page.locator('ion-item');
  await expect(links).toHaveCount(10);
  const hrefs = await links.evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  for (const href of hrefs) {
    await page.goto(`./${href ?? ''}`);
    await expect(page.getByRole('heading', { name: /^Results/ })).toBeVisible();
    await expect(page.getByText(/^No spike is called/)).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
