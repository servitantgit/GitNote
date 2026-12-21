import { expect, test } from '@playwright/test';

test('exposes an installable PWA manifest and service worker', async ({ page, request }) => {
  await page.goto('/');
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifestHref).toBe('/manifest.webmanifest');

  const manifestResponse = await request.get('/manifest.webmanifest');
  expect(manifestResponse.ok()).toBe(true);
  const manifest = await manifestResponse.json();
  expect(manifest.name).toBe('GitNotes');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/app');
  expect(manifest.icons.some((icon: { sizes: string }) => icon.sizes === '512x512')).toBe(true);

  const iconResponse = await request.get('/icons/icon-512.png');
  expect(iconResponse.ok()).toBe(true);
  expect(iconResponse.headers()['content-type']).toContain('image/png');

  const swResponse = await request.get('/sw.js');
  expect(swResponse.ok()).toBe(true);
  const sw = await swResponse.text();
  expect(sw).toContain("startsWith('/auth/')");
});
