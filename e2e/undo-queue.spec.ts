import { expect, test, type Page } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

async function createNote(page: Page, name: string) {
  await page.locator('.create-menu > button[aria-label="Створити"]').click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await dialog.getByLabel('Назва нотатки').fill(name);
  await dialog.getByRole('button', { name: 'Створити' }).click();
  await expect(dialog).toHaveCount(0);
}

async function deleteFromTree(page: Page, fileName: string) {
  const tree = page.getByTestId('workspace-file-tree');
  const row = tree.getByRole('button', { name: fileName, exact: true });
  await row.locator('..').locator('.file-tree-more').click();
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  const dialog = page.getByRole('dialog', { name: 'Видалити файл?' });
  await expect(dialog).toContainText(fileName);
  await expect(dialog).toContainText('60 секунд');
  await dialog.getByRole('button', { name: 'Видалити', exact: true }).click();
  await expect(row).toHaveCount(0);
}

test('sequential deletions keep independent undo entries', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await createNote(page, 'Перша на видалення');
  await createNote(page, 'Друга на видалення');

  await deleteFromTree(page, 'Перша на видалення.md');
  await deleteFromTree(page, 'Друга на видалення.md');

  const notices = page.locator('.undo-notice');
  await expect(notices).toHaveCount(2);
  await expect(notices.nth(0)).toContainText('Друга на видалення.md');
  await expect(notices.nth(1)).toContainText('Перша на видалення.md');

  await notices.nth(0).getByRole('button', { name: 'Скасувати' }).click();
  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'Друга на видалення.md', exact: true })).toBeVisible();
  await expect(notices).toHaveCount(1);

  await notices.nth(0).getByRole('button', { name: 'Скасувати' }).click();
  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'Перша на видалення.md', exact: true })).toBeVisible();
  await expect(notices).toHaveCount(0);
});
