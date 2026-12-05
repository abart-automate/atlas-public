/**
 * Smoke tests: the production build loads the app shell on every browser project, in iOS mode,
 * with the five placeholder tabs.
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';

const TAB_LABELS = ['Hierarchy', 'Panels', 'Devices', 'Networks', 'More'];

test.beforeEach(async ({ page }) => {
  await page.goto('./');
});

test('app loads in iOS mode without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.reload();

  await expect(page).toHaveTitle('Controls Atlas');
  // Ionic marks the document with the active mode; it must be iOS on Android too.
  await expect(page.locator('html')).toHaveClass(/\bios\b/);
  expect(errors).toEqual([]);
});

test('tab bar shows the five tabs in order and opens on Hierarchy', async ({ page }) => {
  const tabs = page.getByRole('tablist').getByRole('tab');
  await expect(tabs).toHaveCount(TAB_LABELS.length);
  for (const [index, label] of TAB_LABELS.entries()) {
    await expect(tabs.nth(index)).toHaveAccessibleName(label);
  }
  await expect(page.getByRole('tab', { name: 'Hierarchy' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tabpanel', { name: 'Hierarchy' })).toBeVisible();
});

test('each tab shows its own page', async ({ page }) => {
  for (const label of TAB_LABELS) {
    await page.getByRole('tab', { name: label }).click();
    await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: label })).toBeVisible();
    await expect(page.getByRole('banner').filter({ visible: true })).toHaveText(label);
  }
});
