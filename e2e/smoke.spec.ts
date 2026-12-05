/**
 * Smoke test: the production build loads and renders the app shell on every browser project.
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';

test('app loads and shows its name', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('./');

  await expect(page).toHaveTitle('Controls Atlas');
  await expect(page.getByRole('heading', { name: 'Controls Atlas' })).toBeVisible();
  expect(errors).toEqual([]);
});
