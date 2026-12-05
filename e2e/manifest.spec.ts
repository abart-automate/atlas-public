/**
 * Installability: the web app manifest is linked, follows the base path, and every icon it or
 * index.html points at loads as an image of the declared size.
 *
 * @packageDocumentation
 */
import { expect, test, type Page } from '@playwright/test';

/** The manifest fields this test reads. */
interface Manifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

/** Reads an attribute of the first element matching `selector`, failing if it is missing. */
async function attribute(page: Page, selector: string, name: string): Promise<string> {
  const value = await page.locator(selector).first().getAttribute(name);
  expect(value, `${selector} ${name}`).not.toBeNull();
  return value ?? '';
}

/** Loads `url` in the page as an image and returns its natural size. */
async function imageSize(page: Page, url: string): Promise<{ width: number; height: number }> {
  return page.evaluate(
    (src) =>
      new Promise<{ width: number; height: number }>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        };
        img.onerror = () => {
          reject(new Error(`Image failed to load: ${src}`));
        };
        img.src = src;
      }),
    url,
  );
}

test('manifest is linked and follows the base path', async ({ page, request, baseURL }) => {
  await page.goto('./');
  const appUrl = new URL(baseURL ?? '');
  const manifestUrl = new URL(await attribute(page, 'link[rel="manifest"]', 'href'), page.url());
  const response = await request.get(manifestUrl.href);
  expect(response.ok()).toBe(true);
  const manifest = (await response.json()) as Manifest;

  expect(manifest).toMatchObject({
    name: 'Controls Atlas',
    short_name: 'Atlas',
    display: 'standalone',
    start_url: appUrl.pathname,
    scope: appUrl.pathname,
    id: appUrl.pathname,
  });
  // index.html repeats the theme colour; the two must agree.
  expect(await attribute(page, 'meta[name="theme-color"]', 'content')).toBe(manifest.theme_color);

  const purposes = manifest.icons.map((icon) => icon.purpose);
  expect(purposes).toContain('maskable');
  for (const size of ['192x192', '512x512']) {
    expect(manifest.icons.some((i) => i.sizes === size && i.purpose === 'any')).toBe(true);
  }
  for (const icon of manifest.icons) {
    const { width, height } = await imageSize(page, new URL(icon.src, manifestUrl).href);
    expect(`${String(width)}x${String(height)}`, icon.src).toBe(icon.sizes);
  }
});

test('favicon and Apple touch icon load', async ({ page }) => {
  await page.goto('./');
  const touchIcon = await attribute(page, 'link[rel="apple-touch-icon"]', 'href');
  expect(await imageSize(page, touchIcon)).toEqual({ width: 180, height: 180 });
  const favicon = await attribute(page, 'link[rel="icon"]', 'href');
  const size = await imageSize(page, favicon);
  expect(size.width).toBeGreaterThan(0);
});

test('Chromium reports the app as installable', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Installability errors are exposed only by Chromium.');
  await page.goto('./');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const session = await page.context().newCDPSession(page);
  const { installabilityErrors } = (await session.send('Page.getInstallabilityErrors')) as {
    installabilityErrors: { errorId: string }[];
  };
  expect(installabilityErrors.map((error) => error.errorId)).toEqual([]);
});
