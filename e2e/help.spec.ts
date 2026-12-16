import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


test.beforeEach(async ({ page }) => {
  await page.goto('/app');
  await expect.poll(async () => {
    if (await page.getByRole('alert').count()) return 'error';
    if (await page.getByLabel('Назва нотатки').count()) return 'ready';
    return 'loading';
  }).toBe('ready');
});

test('opens the in-app help from the top bar and closes it with Escape', async ({ page }) => {
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  const helpButton = page.getByRole('menuitem', { name: 'Довідка' });
  await helpButton.click();

  const dialog = page.getByRole('dialog', { name: 'Довідка GitNotes' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Режими Markdown' })).toBeVisible();
  await expect(dialog.getByText('Пошук і заміна в поточній нотатці.')).toBeVisible();
  await expect(dialog.getByText('Кнопка «Перевірити GitHub» лише читає віддалене дерево й показує відмінності та перетини з локальними змінами. Вона не завантажує новий вміст і не перезаписує локальні файли. Автоматичної синхронізації немає.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Закрити довідку' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Закрити довідку' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(helpButton).toBeFocused();
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toHaveAttribute('aria-expanded', 'true');
});

test('keeps the help dialog within a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Довідка' }).click();
  const dialog = page.getByRole('dialog', { name: 'Довідка GitNotes' });
  await expect(dialog).toBeVisible();

  const bounds = await dialog.boundingBox();
  expect(bounds?.width).toBeLessThanOrEqual(366);
  expect(bounds?.height).toBeLessThanOrEqual(844 * 0.92);
});
