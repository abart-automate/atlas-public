/**
 * The project list (Phase 5 A4): create, open, the header's project button, reopening on the
 * current project, delete, and links to a project not on the phone.
 *
 * @packageDocumentation
 */
import { expect, test } from '@playwright/test';
import {
  createProject,
  enterApp,
  enterProject,
  openAlert,
  openProjectList,
  openRoute,
  visibleTitle,
} from './app.ts';

test('a new phone shows an empty project list', async ({ page }) => {
  await enterApp(page);
  await expect(visibleTitle(page)).toHaveText('Projects');
  await expect(page.getByText('No projects on this phone yet')).toBeVisible();
});

test('a created project opens, names the header, and the app reopens on it', async ({ page }) => {
  await enterApp(page);
  const id = await createProject(page, 'Plant 7');
  const projectButton = page.getByRole('link', { name: 'Projects (open: Plant 7)' });
  await expect(projectButton.filter({ visible: true })).toBeVisible();
  await openRoute(page, './');
  await expect(page).toHaveURL(new RegExp(`#/p/${id}/hierarchy$`));
  await openProjectList(page);
  await expect(page.locator('ion-list h2')).toHaveText(['Plant 7']);
  await expect(page.getByText('No records yet')).toBeVisible();
});

test('the list is in natural order, and a blank name creates nothing', async ({ page }) => {
  await enterApp(page);
  await createProject(page, 'Plant 10');
  await openProjectList(page);
  await createProject(page, 'Plant 9');
  await openProjectList(page);
  const alert = await openAlert(page, () =>
    page.getByRole('button', { name: 'New project' }).first().click(),
  );
  await alert.getByRole('button', { name: 'Create' }).click();
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await expect(alert).toBeHidden();
  await expect(page.locator('ion-list h2')).toHaveText(['Plant 9', 'Plant 10']);
});

test('a deleted project leaves the list, and the app no longer opens on it', async ({ page }) => {
  await enterApp(page);
  const id = await createProject(page, 'Old site');
  await openProjectList(page);
  // Ionic keeps earlier pages mounted: swipe the row on the project list that is showing. Opened
  // before the row has measured its options (seen on CI WebKit), it moves by 0 px and Delete
  // stays hidden, so open it again until Delete shows.
  const row = page.locator('ion-item-sliding').filter({ visible: true }).first();
  const deleteOption = page.getByRole('button', { name: 'Delete' });
  await expect(async () => {
    await row.evaluate(async (item) => {
      await (item as HTMLElement & { open(side: string): Promise<void> }).open('end');
    });
    await expect(deleteOption).toBeVisible({ timeout: 1000 });
  }).toPass();
  const alert = await openAlert(page, () => deleteOption.click());
  await alert.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No projects on this phone yet')).toBeVisible();
  await openRoute(page, `./#/p/${id}/devices`);
  await expect(page).toHaveURL(/#\/projects$/);
  await openRoute(page, './');
  await expect(page).toHaveURL(/#\/projects$/);
});

test('More lists the classes without a tab, and Projects', async ({ page }) => {
  await enterProject(page);
  await page.getByRole('tab', { name: 'More' }).click();
  const more = page.locator('ion-list').filter({ visible: true });
  for (const label of ['Areas', 'Power', 'Safety Circuits', 'Network Switches', 'Controllers']) {
    await expect(more.getByText(label, { exact: true })).toBeVisible();
  }
  await more.getByText('Controllers', { exact: true }).click();
  await expect(visibleTitle(page)).toHaveText('Controllers');
  await expect(page.getByText('No Controllers yet.')).toBeVisible();
  await page.getByRole('button', { name: 'back' }).filter({ visible: true }).click();
  await more.getByText('Projects', { exact: true }).click();
  await expect(page).toHaveURL(/#\/projects$/);
});

test('a new project’s Hierarchy says it is empty and offers a new Area', async ({ page }) => {
  await enterProject(page);
  await expect(page.getByText(/Nothing here yet/)).toBeVisible();
  await page.getByRole('link', { name: 'New Area' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/hierarchy\/new\/area$/);
});
