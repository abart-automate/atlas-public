/**
 * Smoke tests: the production build loads the app shell on every browser project, in iOS mode,
 * the first-run prompt, and a project's five tabs on hash routes (Phase 5 A1 to A4).
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';
import { enterProject, openRoute, TEST_USER, visibleTitle } from './app.ts';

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

test('first run asks for a name once, then opens the project list', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('tab')).toHaveCount(0);
  const continueButton = page.getByRole('button', { name: 'Continue' });
  await expect(continueButton).toBeDisabled();
  await page.getByLabel('Your name').fill('   ');
  await expect(continueButton).toBeDisabled();
  await page.getByLabel('Your name').fill(TEST_USER);
  await page.getByLabel('Your name').press('Enter');
  await expect(page).toHaveURL(/#\/projects$/);
  await page.reload();
  await expect(visibleTitle(page)).toHaveText('Projects');
  await expect(page.getByLabel('Your name')).toHaveCount(0);
});

test('a project shows the five tabs in order and opens on Hierarchy', async ({ page }) => {
  await enterProject(page);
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
  await enterProject(page);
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
  const id = await enterProject(page);
  await openRoute(page, `./#/p/${id}/devices/media/m1`);
  await expect(visibleTitle(page)).toHaveText('media m1');
  await expect(page.getByRole('tab', { name: 'Devices' })).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(visibleTitle(page)).toHaveText('media m1');
  await page.getByRole('button', { name: 'back' }).filter({ visible: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/p/${id}/devices$`));
  await expect(visibleTitle(page)).toHaveText('Devices');
});

test('each tab keeps its own stack', async ({ page }) => {
  const id = await enterProject(page);
  await openRoute(page, `./#/p/${id}/devices/list/device`);
  await expect(visibleTitle(page)).toHaveText('list device');
  await page.getByRole('tab', { name: 'Panels' }).click();
  await expect(visibleTitle(page)).toHaveText('Panels');
  await page.getByRole('tab', { name: 'Devices' }).click();
  await expect(visibleTitle(page)).toHaveText('list device');
});
