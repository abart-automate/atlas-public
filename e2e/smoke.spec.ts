/**
 * Smoke tests: the production build loads the app shell on every browser project, in iOS mode,
 * with the five tabs on hash routes (Phase 5 A1).
 *
 * @packageDocumentation
 */
import { expect, test, type Page } from '@playwright/test';
import { enterApp, TEST_USER } from './app.ts';

const TAB_LABELS = ['Hierarchy', 'Panels', 'Devices', 'Networks', 'More'];

test('app loads in iOS mode without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./');

  await expect(page).toHaveTitle('Controls Atlas');
  // Ionic marks the document with the active mode; it must be iOS on Android too.
  await expect(page.locator('html')).toHaveClass(/\bios\b/);
  expect(errors).toEqual([]);
});

test('first run asks for a name once, then opens the tabs', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('tab')).toHaveCount(0);
  const continueButton = page.getByRole('button', { name: 'Continue' });
  await expect(continueButton).toBeDisabled();
  await page.getByLabel('Your name').fill('   ');
  await expect(continueButton).toBeDisabled();
  await page.getByLabel('Your name').fill(TEST_USER);
  await page.getByLabel('Your name').press('Enter');
  await expect(page.getByRole('tablist')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('tablist')).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0);
});

test('tab bar shows the five tabs in order and opens on Hierarchy', async ({ page }) => {
  await enterApp(page);
  await expect(page).toHaveURL(/#\/p\/[^/]+\/hierarchy$/);
  const tabs = page.getByRole('tablist').getByRole('tab');
  await expect(tabs).toHaveCount(TAB_LABELS.length);
  for (const [index, label] of TAB_LABELS.entries()) {
    await expect(tabs.nth(index)).toHaveAccessibleName(label);
  }
  await expect(page.getByRole('tab', { name: 'Hierarchy' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(visibleTitle(page)).toHaveText('Hierarchy');
});

test('each tab shows its own page and URL', async ({ page }) => {
  await enterApp(page);
  for (const label of TAB_LABELS) {
    await page.getByRole('tab', { name: label }).click();
    await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(new RegExp(`/${label.toLowerCase()}$`));
    await expect(visibleTitle(page)).toHaveText(label);
  }
});

test('a deep link opens its screen in its tab, survives a reload, and goes back to the tab', async ({
  page,
}) => {
  await enterApp(page, './#/p/demo/devices/r/d1');
  await expect(visibleTitle(page)).toHaveText('record d1');
  await expect(page.getByRole('tab', { name: 'Devices' })).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(visibleTitle(page)).toHaveText('record d1');
  await page.getByRole('button', { name: 'back' }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/#\/p\/demo\/devices$/);
  await expect(visibleTitle(page)).toHaveText('Devices');
});

test('each tab keeps its own stack', async ({ page }) => {
  await enterApp(page, './#/p/demo/devices');
  await page.goto('./#/p/demo/devices/list/device');
  await expect(visibleTitle(page)).toHaveText('list device');
  await page.getByRole('tab', { name: 'Panels' }).click();
  await expect(visibleTitle(page)).toHaveText('Panels');
  await page.getByRole('tab', { name: 'Devices' }).click();
  await expect(visibleTitle(page)).toHaveText('list device');
});

/** The title of the page on screen (Ionic keeps earlier pages in the DOM, hidden). */
function visibleTitle(page: Page) {
  return page.locator('ion-header:not([collapse]) ion-title').filter({ visible: true }).first();
}
