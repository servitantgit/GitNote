import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

test('selects, sorts, bulk deletes and undoes local files', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const tree = page.getByTestId('workspace-file-tree');
  await tree.getByLabel('Сортування файлів').selectOption('name');
  await tree.getByRole('button', { name: 'Вибрати' }).click();
  await tree.getByLabel(/Вибрати .*\.md/).first().check();
  await expect(tree.getByText('Вибрано: 1')).toBeVisible();
  await tree.getByRole('button', { name: 'Видалити' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Видалити файл?');
  await dialog.getByRole('button', { name: 'Видалити', exact: true }).click();
  await expect(page.locator('.undo-notice').first().getByRole('button', { name: 'Скасувати' })).toBeVisible();
  await page.locator('.undo-notice').first().getByRole('button', { name: 'Скасувати' }).click();
  await expect(tree.getByRole('button', { name: /Демонстраційна вкладка\.md|welcome/i }).first()).toBeVisible();
});
