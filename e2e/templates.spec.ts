import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

test('creates from a built-in template and saves current note as a device-local template', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await page.getByRole('button', { name: 'Створити', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Створити з шаблону' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити з шаблону' });
  await expect(dialog.getByText(/Власні шаблони зберігаються лише в цьому браузері/)).toBeVisible();
  await dialog.getByLabel(/Список справ/).check();
  await dialog.getByLabel('Назва документа').fill('Справи на тиждень');
  await expect(dialog.getByText(/Буде створено:/)).toContainText('Справи на тиждень.md');
  await dialog.getByRole('button', { name: 'Створити', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Справи на тиждень');
  await expect(page.locator('.cm-content')).toContainText('Список справ');

  await page.getByRole('button', { name: 'Зберегти як шаблон' }).click();
  const prompt = page.getByRole('dialog', { name: 'Зберегти як шаблон' });
  await prompt.getByLabel('Назва шаблону').fill('Мої справи');
  await prompt.getByRole('button', { name: 'Зберегти шаблон' }).click();
  await expect(page.getByText(/Шаблон «Мої справи» збережено в цьому браузері/)).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Створити', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Створити з шаблону' }).click();
  await expect(page.getByRole('dialog', { name: 'Створити з шаблону' }).getByRole('radio', { name: /Мої справи/ })).toBeVisible();
});
