/**
 * Creating and editing a record (Phase 5 B8): a new record is a draft until Save; a stored one
 * commits each change, with Undo and Redo in the toolbar, and keeps it across a reload; Delete
 * (B9) confirms, then leaves the record's screen.
 *
 * @packageDocumentation
 */
import { expect, test, type Page } from '@playwright/test';
import { enterProject, openAlert, visibleTitle } from './app.ts';

/** The text box labelled `label` on the page on screen. */
function textBox(page: Page, label: string) {
  return page.getByRole('textbox', { name: label }).filter({ visible: true });
}

/** A toolbar button on the page on screen. */
function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true }).filter({ visible: true });
}

test('a new Area is a draft until Save, then commits each change with undo and redo', async ({
  page,
}) => {
  const id = await enterProject(page);
  await page.getByRole('link', { name: 'New Area' }).filter({ visible: true }).first().click();
  await expect(visibleTitle(page)).toHaveText('New Area');
  await expect(page).toHaveURL(new RegExp(`#/p/${id}/hierarchy/new/area$`));

  await textBox(page, 'Name *').fill('Hall A');
  await button(page, 'Save').click();
  await expect(page).toHaveURL(new RegExp(`#/p/${id}/hierarchy/r/[^/]+$`));
  await expect(visibleTitle(page)).toHaveText('Hall A');
  await expect(button(page, 'Undo')).toBeDisabled();

  const description = textBox(page, 'Description');
  await description.fill('North end');
  await description.blur();
  await expect(button(page, 'Undo')).toBeEnabled();

  await button(page, 'Undo').click();
  await expect(description).toHaveValue('');
  await expect(button(page, 'Redo')).toBeEnabled();
  await button(page, 'Redo').click();
  await expect(description).toHaveValue('North end');

  await page.reload();
  await expect(visibleTitle(page)).toHaveText('Hall A');
  await expect(textBox(page, 'Description')).toHaveValue('North end');

  const alert = await openAlert(page, () => button(page, 'Delete Area').click());
  await expect(alert).toContainText('Delete “Hall A”?');
  await alert.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(new RegExp(`#/p/${id}/hierarchy$`));
  await expect(visibleTitle(page)).toHaveText('Hierarchy');
  await expect(page.getByText('Hall A')).toHaveCount(0);
});

test('a class list starts empty, creates from "+", and lists the new record', async ({ page }) => {
  const id = await enterProject(page);
  await page.getByRole('tab', { name: 'More' }).click();
  await page
    .locator('ion-list')
    .filter({ visible: true })
    .getByText('Areas', { exact: true })
    .click();
  await expect(visibleTitle(page)).toHaveText('Areas');
  await expect(page.getByText('No Areas yet.')).toBeVisible();

  await page.getByRole('link', { name: 'New Area' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/p/${id}/more/new/area$`));
  await textBox(page, 'Name *').fill('Hall B');
  await button(page, 'Save').click();
  await expect(visibleTitle(page)).toHaveText('Hall B');

  await page.getByRole('button', { name: 'back' }).filter({ visible: true }).click();
  await expect(visibleTitle(page)).toHaveText('Areas');
  const row = page.locator('ion-card').filter({ visible: true, hasText: 'Hall B' });
  await expect(row).toBeVisible();
  await row.click();
  await expect(visibleTitle(page)).toHaveText('Hall B');
});
