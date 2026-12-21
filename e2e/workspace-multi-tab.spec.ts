import { expect, test, type Page } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';

async function createNote(page: Page, name: string) {
  const trigger = page.locator('.create-menu > button[aria-label="Створити"]');
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await dialog.getByLabel('Назва файлу').fill(name);
  await dialog.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByRole('tab', { name })).toBeVisible();
}

test('shared tabs merge across browser tabs while active tab stays per-window', async ({ context }) => {
  const first = await context.newPage();
  await authenticateTestUser(first);
  await first.goto('/app');
  await expect(first.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  const second = await context.newPage();
  await authenticateTestUser(second);
  await second.goto('/app');
  await expect(second.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await createNote(first, 'Перша нотатка');
  await createNote(second, 'Друга нотатка');

  // Open documents are shared: both windows see both tabs.
  await expect(first.getByRole('tab', { name: 'Друга нотатка' })).toBeVisible();
  await expect(second.getByRole('tab', { name: 'Перша нотатка' })).toBeVisible();

  // Active selection is per-window.
  await expect(first.getByLabel('Назва нотатки')).toHaveValue('Перша нотатка');
  await expect(second.getByLabel('Назва нотатки')).toHaveValue('Друга нотатка');

  // Closing in one window removes the tab in the other (tombstone, no resurrection).
  await first.getByRole('button', { name: 'Закрити вкладку' }).last().click();
  await expect(second.getByRole('tab', { name: 'Друга нотатка' })).toHaveCount(0);

  await first.reload();
  await expect(first.getByRole('tab', { name: 'Перша нотатка' })).toBeVisible();
  await expect(first.getByRole('tab', { name: 'Друга нотатка' })).toHaveCount(0);
});
