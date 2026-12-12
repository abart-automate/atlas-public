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
      // Chromium's fake camera and microphone, allowed without a prompt, for Rapid and audio.
      ...(browserName === 'chromium'
        ? {
            args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
            permissions: ['camera', 'microphone'],
          }
        : {}),
    });
    const page = context.pages()[0] ?? (await context.newPage());
    await use(page);
    await context.close();
    // On Windows the browser may hold the profile for seconds after closing; a leftover folder in
    // the system's temp folder is harmless, so cleanup never fails the test.
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Left for the system to clear.
    }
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
  await expect(camera).toHaveAttribute('accept', 'image/*');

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

test('Rapid capture saves every shot from the in-app camera, in order', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium has a fake camera in Playwright');
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();

  await page.getByRole('button', { name: 'Start camera (Rapid)' }).click();
  const shutter = page.getByRole('button', { name: 'Shutter' });
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  // Chromium's fake camera offers no zoom or torch, so no controls show (the iPhone's do).
  await expect(page.getByLabel('Camera controls')).toHaveCount(0);
  for (let shot = 0; shot < 3; shot += 1) await shutter.click();
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await expect(page.getByText('Camera off.')).toBeVisible({ timeout: 30_000 });

  // The camera's details row, then one row per shot.
  const rows = page.locator('.spike-results tbody tr');
  await expect(rows).toHaveCount(4);
  const header = await page.locator('.spike-results thead th').allTextContents();
  const sameColumn = header.indexOf('sameBytes');
  const fileColumn = header.indexOf('file');
  const names: string[] = [];
  for (const index of [1, 2, 3]) {
    await expect(rows.nth(index).locator('td').nth(sameColumn)).toHaveText('true');
    names.push(await rows.nth(index).locator('td').nth(fileColumn).innerText());
  }
  expect(names.every((name) => /^IMG_\d{8}_\d{6}_\d{3}\.jpg$/.test(name))).toBe(true);
  expect([...names].sort()).toEqual(names);
  expect(errors).toEqual([]);
});

test('records a voice note and saves it byte for byte', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium has a fake microphone in Playwright');
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();

  await page.getByRole('button', { name: 'Record audio' }).click();
  await expect(page.getByText('Recording.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Recording\. [2-9] s/)).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Stop and save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible({ timeout: 30_000 });

  const rows = page.locator('.spike-results tbody tr');
  await expect(rows).toHaveCount(1);
  const header = await page.locator('.spike-results thead th').allTextContents();
  const cell = (name: string) => rows.nth(0).locator('td').nth(header.indexOf(name));
  await expect(cell('sameBytes')).toHaveText('true');
  await expect(cell('file')).toHaveText(/^AUDIO_\d{8}_\d{6}_\d{3}\.(m4a|webm|ogg)$/);
  await expect(cell('type')).toHaveText(/^audio\//);
  await expect(cell('thumbnail')).toHaveText('none');
  expect(errors).toEqual([]);
});

test('video-quality spike records in the app and measures the clip', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium has a fake camera in Playwright');
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/video-quality');
  await page.getByRole('button', { name: 'Record video' }).click();
  const stop = page.getByRole('button', { name: 'Stop' });
  await expect(stop).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2500);
  await stop.click();

  const rows = page.locator('.spike-results tbody tr');
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await expect(rows.nth(0)).toContainText('in-app 1080p @ 5 Mbit/s');
  await expect(rows.nth(0)).toContainText('1920×1080');
  await expect(rows.nth(0)).toContainText('video/');
  await expect(page.getByRole('button', { name: 'Share last clip' })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('saved media survives a relaunch, byte for byte', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();
  await page.getByLabel('Import media files').setInputFiles([
    { name: 'A.JPG', mimeType: 'image/jpeg', buffer: await jpegBytes(page, 800, 600) },
    { name: 'B.JPG', mimeType: 'image/jpeg', buffer: await jpegBytes(page, 600, 800) },
  ]);
  await expect(page.getByText('Import 2: done.')).toBeVisible({ timeout: 30_000 });

  await page.reload();
  await page.getByRole('button', { name: 'Check after relaunch' }).click();
  await expect(page.getByText('Check after relaunch: done.')).toBeVisible({ timeout: 30_000 });
  const rows = page.locator('.spike-results tbody tr');
  await expect(rows).toHaveCount(3);
  const header = await page.locator('.spike-results thead th').allTextContents();
  const ok = header.indexOf('ok');
  for (const index of [0, 1, 2]) {
    await expect(rows.nth(index).locator('td').nth(ok)).toHaveText('true');
  }
  await expect(rows.nth(2)).toContainText('after relaunch: summary');
  // One Area: the page's sessions share it rather than each making their own.
  await expect(rows.nth(2).locator('td').nth(header.indexOf('areas'))).toHaveText('1');
  expect(errors).toEqual([]);
});

test('seeds 1,000 devices and scrolls the list to the end', async ({ page }, testInfo) => {
  // Heavy: desktop Chromium only. Playwright's WebKit on Windows stores blobs far more slowly
  // than a phone (300 devices in 2 minutes), so Safari's numbers come from the iPhone (E3).
  test.skip(testInfo.project.name !== 'chromium', 'Heavy: desktop Chromium only');
  test.setTimeout(180_000);
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Seed 1,000 devices' }).click();
  await expect(page.getByText(/^Seeded in/)).toBeVisible({ timeout: 120_000 });
  // The list shows its first page as soon as the data is seeded.
  await expect(page.getByLabel('Device list').getByText('VFD-1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Scroll the list' }).click();
  await expect(page.getByText(/^Scrolled 1000 devices/)).toBeVisible({ timeout: 120_000 });

  const rows = page.locator('.spike-results tbody tr');
  const header = await page.locator('.spike-results thead th').allTextContents();
  const scroll = rows.filter({ hasText: 'scale scroll' });
  const cell = (name: string) => scroll.locator('td').nth(header.indexOf(name));
  await expect(cell('rowsShown')).toHaveText('1000');
  await expect(cell('thumbnailsShown')).toHaveText('1000');
  await expect(cell('pages')).toHaveText('21');
  await expect(page.getByLabel('Device list').getByText('VFD-1000')).toBeAttached();
  console.info(
    `E2 scroll (${testInfo.project.name}): ${await scroll.innerText()}`.replace(/\s+/g, ' '),
  );
  expect(errors).toEqual([]);
});

/** A short video recorded in the page from an animated canvas, or `undefined` if unsupported. */
async function recordedVideo(
  page: Page,
): Promise<{ buffer: Buffer; mimeType: string } | undefined> {
  const result = await page.evaluate(async () => {
    if (typeof MediaRecorder === 'undefined') return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext('2d');
    if (context === null) return undefined;
    const stream = canvas.captureStream(30);
    const type = ['video/mp4', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    if (type === undefined) return undefined;
    const recorder = new MediaRecorder(stream, { mimeType: type });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    let frame = 0;
    const timer = setInterval(() => {
      frame += 1;
      context.fillStyle = `hsl(${String((frame * 12) % 360)} 60% 50%)`;
      context.fillRect(0, 0, 320, 240);
    }, 33);
    recorder.start(100);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.stop();
    await stopped;
    clearInterval(timer);
    const blob = new Blob(chunks, { type: recorder.mimeType });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { base64: btoa(binary), mimeType: recorder.mimeType.split(';')[0] ?? type };
  });
  return result === undefined
    ? undefined
    : { buffer: Buffer.from(result.base64, 'base64'), mimeType: result.mimeType };
}

test('imports a video with its size and a poster thumbnail, promptly', async ({ page }) => {
  await page.goto('./#/spike/media');
  const video = await recordedVideo(page);
  test.skip(video === undefined, 'This browser cannot record a test video');
  if (video === undefined) return;
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();
  await page.getByLabel('Import media files').setInputFiles({
    name: `clip.${video.mimeType === 'video/mp4' ? 'mp4' : 'webm'}`,
    mimeType: video.mimeType,
    buffer: video.buffer,
  });
  await expect(page.getByText('Import 1: done.')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.spike-results tbody tr')).toHaveCount(1);
  const header = await page.locator('.spike-results thead th').allTextContents();
  const row = page.locator('.spike-results tbody tr').nth(0);
  const cell = (name: string) => row.locator('td').nth(header.indexOf(name));
  await expect(cell('sameBytes')).toHaveText('true');
  await expect(cell('size')).toHaveText('320×240');
  await expect(cell('thumbnail')).toHaveText('320×240');
  // The save no longer waits out a decoder timeout.
  expect(Number(await cell('saveMs').innerText())).toBeLessThan(5_000);
});

test('records a video in the app and saves it with a poster thumbnail', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium has a fake camera in Playwright');
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('./#/spike/media');
  await page.getByRole('button', { name: 'Clear check data' }).click();
  await expect(page.getByText('Clear: done.')).toBeVisible();

  await page.getByRole('button', { name: 'Record video (in app)' }).click();
  await expect(page.getByText(/Recording\. [2-9] s/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Stop and save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.spike-results tbody tr')).toHaveCount(1);

  const header = await page.locator('.spike-results thead th').allTextContents();
  const row = page.locator('.spike-results tbody tr').nth(0);
  const cell = (name: string) => row.locator('td').nth(header.indexOf(name));
  await expect(cell('mode')).toHaveText('video');
  await expect(cell('sameBytes')).toHaveText('true');
  await expect(cell('file')).toHaveText(/^VID_\d{8}_\d{6}_\d{3}\.(mp4|webm)$/);
  await expect(cell('size')).toHaveText('1920×1080');
  await expect(cell('thumbnail')).toHaveText('320×180');
  expect(errors).toEqual([]);
});
