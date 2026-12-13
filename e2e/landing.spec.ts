import { expect, test } from '@playwright/test';

test('shows the GitNotes landing page and clear entry points', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Нотатки й документи. Під вашим контролем.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' })).toHaveAttribute('href', '/auth/login');
  await expect(page.getByRole('link', { name: 'Відкрити локальний простір' })).toHaveAttribute('href', '/app');
  await expect(page.getByRole('heading', { name: 'Різні формати' })).toBeVisible();
  await expect(page.getByText('Підключення репозиторіїв, перегляд змін і керування версіями впроваджуються поетапно.')).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
});

test('consumes the GitHub OAuth token fragment without leaving it in the address bar', async ({ page }) => {
  await page.goto('/#gh_token=example-access-token');

  await expect(page.getByRole('status')).toContainText('GitHub авторизовано.');
  await expect(page.getByRole('link', { name: 'Перейти до робочого простору' })).toHaveAttribute('href', '/app');
  await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('gitnotes.github.access-token')))
    .toBe('example-access-token');
  await expect.poll(() => new URL(page.url()).hash).toBe('');
});

test('keeps the landing page readable on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Нотатки й документи. Під вашим контролем.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' })).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
});
