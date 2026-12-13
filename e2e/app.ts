/**
 * Helpers shared by the app's end-to-end tests.
 *
 * @packageDocumentation
 */
import { expect, type Page } from '@playwright/test';

/** The name the tests give at first run. */
export const TEST_USER = 'Test Tech';

/**
 * Opens the app in a fresh profile and gets past the first-run name prompt (the app then shows
 * the project list), then opens `path` (a `./#/…` route) when given.
 */
export async function enterApp(page: Page, path?: string): Promise<void> {
  await page.goto('./');
  await page.getByLabel('Your name').fill(TEST_USER);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/#\/projects$/);
  if (path !== undefined) await openRoute(page, path);
}

/**
 * Opens `path` (a `./#/…` route) with a full page load, as a link from outside the app does.
 * Changing only the hash of a loaded page is a "pop" navigation, which Ionic's router treats as
 * Back (it returns to the previous page), so tests never do that.
 */
export async function openRoute(page: Page, path: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(path);
}

/** Goes to the project list through the header's project button. */
export async function openProjectList(page: Page): Promise<void> {
  await page
    .getByRole('link', { name: /^Projects \(open: / })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(/#\/projects$/);
}

/** Creates a project named `name` from the project list; the app opens it. Returns its ID. */
export async function createProject(page: Page, name: string): Promise<string> {
  const alert = await openAlert(page, () =>
    page.getByRole('button', { name: 'New project' }).first().click(),
  );
  await alert.getByPlaceholder('Name').fill(name);
  await alert.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/hierarchy$/);
  await expect(alert).toBeHidden();
  return decodeURIComponent(/#\/p\/([^/]+)\//.exec(page.url())?.[1] ?? '');
}

/** Opens the app in a fresh profile with one new project open. Returns its ID. */
export async function enterProject(page: Page, name = 'Plant 1'): Promise<string> {
  await enterApp(page);
  return createProject(page, name);
}

/** The title of the page on screen (Ionic keeps earlier pages in the DOM, hidden). */
export function visibleTitle(page: Page) {
  return page.locator('ion-header:not([collapse]) ion-title').filter({ visible: true }).first();
}

/**
 * Does `open` (a tap that opens an Ionic alert) and resolves once the alert has finished opening:
 * text typed into it while it animates in can be lost.
 */
export async function openAlert(page: Page, open: () => Promise<void>) {
  await page.evaluate(() => {
    const target = window as unknown as { alertOpened?: Promise<void> };
    target.alertOpened = new Promise((resolve) => {
      document.addEventListener(
        'ionAlertDidPresent',
        () => {
          resolve();
        },
        { once: true },
      );
    });
  });
  await open();
  await page.evaluate(() => (window as unknown as { alertOpened?: Promise<void> }).alertOpened);
  return page.locator('ion-alert');
}
