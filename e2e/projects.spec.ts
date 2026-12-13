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
  await page
    .locator('ion-item-sliding')
    .first()
    .evaluate(async (item) => {
      await (item as HTMLElement & { open(side: string): Promise<void> }).open('end');
    });
  const alert = await openAlert(page, () => page.getByRole('button', { name: 'Delete' }).click());
  await alert.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No projects on this phone yet')).toBeVisible();
  await openRoute(page, `./#/p/${id}/devices`);
  await expect(page).toHaveURL(/#\/projects$/);
  await openRoute(page, './');
  await expect(page).toHaveURL(/#\/projects$/);
});
