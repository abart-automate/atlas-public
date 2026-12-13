/**
 * Helpers shared by the app's end-to-end tests.
 *
 * @packageDocumentation
 */
import { expect, type Page } from '@playwright/test';

/** The name the tests give at first run. */
export const TEST_USER = 'Test Tech';

/**
 * Opens the app in a fresh profile and gets past the first-run name prompt, then opens `path`
 * (a `./#/…` route) when given.
 */
export async function enterApp(page: Page, path?: string): Promise<void> {
  await page.goto('./');
  await page.getByLabel('Your name').fill(TEST_USER);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('tablist')).toBeVisible();
  if (path !== undefined) await page.goto(path);
}
