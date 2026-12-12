/**
 * The media pipeline in real browsers (Chromium and WebKit, desktop and phone emulation), through
 * the hidden media check page: photos made in the page are imported, saved with the real decoders
 * (thumbnail, size), read back, and compared with their source byte for byte.
 *
 * Runs in a persistent browser profile: WebKit refuses to store Blobs in IndexedDB in an
 * ephemeral (private-browsing-like) context, which is Playwright's default, but stores them in a
 * persistent one, as an installed app has.
 *
 * @packageDocumentation
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';

/** `page` from a persistent profile in a fresh folder, removed afterwards. */
const test = base.extend<{ page: Page }>({
  page: async ({ playwright, browserName }, use, testInfo) => {
    const folder = mkdtempSync(join(tmpdir(), 'atlas-media-'));
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } =
      testInfo.project.use;
    const context = await playwright[browserName].launchPersistentContext(folder, {
      ...(viewport === undefined ? {} : { viewport }),
      ...(userAgent === undefined ? {} : { userAgent }),
      ...(deviceScaleFactor === undefined ? {} : { deviceScaleFactor }),
      ...(isMobile === undefined || browserName === 'firefox' ? {} : { isMobile }),
      ...(hasTouch === undefined ? {} : { hasTouch }),
      ...(baseURL === undefined ? {} : { baseURL }),
    });
    const page = context.pages()[0] ?? (await context.newPage());
    await use(page);
    await context.close();
    rmSync(folder, { recursive: true, force: true });
  },
});

/** A `width` × `height` JPEG drawn in the page, as bytes. */
async function jpegBytes(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('no 2d context');
      context.fillStyle = '#2a6';
      context.fillRect(0, 0, w, h);
      context.fillStyle = '#fff';
      context.fillRect(0, 0, w / 2, h / 3);
      return canvas.toDataURL('image/jpeg', 0.9).split(',')[1] ?? '';
    },
    [width, height] as const,
  );
  return Buffer.from(base64, 'base64');
}

test('imports photos with thumbnails and keeps every original byte for byte', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();

  const landscape = await jpegBytes(page, 1600, 1200);
  const portrait = await jpegBytes(page, 900, 1600);
  await page.getByLabel('Import media files').setInputFiles([
    { name: 'IMG_0001.JPG', mimeType: 'image/jpeg', buffer: landscape },
    { name: 'IMG_0002.JPG', mimeType: 'image/jpeg', buffer: portrait },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not media') },
  ]);
  await expect(page.getByText('Import 3: done.')).toBeVisible({ timeout: 30_000 });

  const rows = page.locator('.spike-results tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('IMG_0001.JPG');
  await expect(rows.nth(0)).toContainText('1600×1200');
  await expect(rows.nth(0)).toContainText('320×240');
  await expect(rows.nth(1)).toContainText('900×1600');
  await expect(rows.nth(1)).toContainText('180×320');
  await expect(rows.nth(2)).toContainText('This slot does not take text/plain');
  // sameBytes is true for both photos: the stored original matches its source exactly.
  const header = await page.locator('.spike-results thead th').allTextContents();
  const sameColumn = header.indexOf('sameBytes');
  expect(sameColumn).toBeGreaterThanOrEqual(0);
  for (const index of [0, 1]) {
    await expect(rows.nth(index).locator('td').nth(sameColumn)).toHaveText('true');
  }
  expect(errors).toEqual([]);
});

test('Full-res capture saves each shot, then offers "Take another"', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();

  const camera = page.getByLabel('Take a photo');
  await expect(page.getByRole('button', { name: 'Take photo (Full-res)' })).toBeEnabled();
  await expect(camera).toHaveAttribute('capture', 'environment');
  await expect(camera).toHaveAttribute('accept', 'image/*,video/*');

  await camera.setInputFiles({
    name: 'image.jpg',
    mimeType: 'image/jpeg',
    buffer: await jpegBytes(page, 1200, 1600),
  });
  await expect(page.getByText('Save shot: done.')).toBeVisible({ timeout: 30_000 });
  const another = page.getByRole('button', { name: 'Take another' });
  await expect(another).toBeEnabled();

  await camera.setInputFiles({
    name: 'image.jpg',
    mimeType: 'image/jpeg',
    buffer: await jpegBytes(page, 1600, 1200),
  });
  const rows = page.locator('.spike-results tbody tr');
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.nth(0)).toContainText('1200×1600');
  await expect(rows.nth(1)).toContainText('1600×1200');
  const header = await page.locator('.spike-results thead th').allTextContents();
  const sameColumn = header.indexOf('sameBytes');
  for (const index of [0, 1]) {
    await expect(rows.nth(index).locator('td').nth(sameColumn)).toHaveText('true');
  }
  expect(errors).toEqual([]);
});
