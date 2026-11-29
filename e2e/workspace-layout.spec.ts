import { expect, test } from '@playwright/test';

test('desktop workspace presents a clear file navigation and document surface', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  await expect(page.locator('.topbar')).toHaveCSS('height', '64px');
  await expect(page.locator('.sidebar')).toHaveCSS('width', '264px');
  await expect(page.locator('.document-tabs')).toBeVisible();
  await expect(page.locator('.editor-frame')).toHaveCSS('border-radius', '14px');
  await expect(page.locator('.workspace-file-tree')).toBeVisible();
});

test('mobile workspace keeps navigation controls available without horizontal page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Перемкнути навігацію' })).toBeVisible();
  await expect(page.locator('.document-area')).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
});
