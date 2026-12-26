import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

async function createNote(page: import('@playwright/test').Page, name: string) {
  await page.locator('.create-menu > button[aria-label="Створити"]').click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await dialog.getByLabel('Назва нотатки').fill(name);
  await dialog.getByRole('button', { name: 'Створити' }).click();
  await expect(dialog).toHaveCount(0);
}

test('create form keeps input on foreign extension and previews the final path', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.locator('.create-menu > button[aria-label="Створити"]').click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await dialog.getByLabel('Назва нотатки').fill('Рахунок.docx');
  await expect(dialog.getByRole('alert')).toContainText('Тут створюється файл .md');
  await expect(dialog.getByLabel('Назва нотатки')).toHaveValue('Рахунок.docx');
  await expect(dialog.getByRole('button', { name: 'Створити' })).toBeDisabled();

  await dialog.getByLabel('Назва нотатки').fill('Рахунок.md');
  await expect(dialog).toContainText('Буде створено:');
  await expect(dialog).toContainText('Рахунок.md');
  await expect(dialog).not.toContainText('Рахунок.md.md');
  await dialog.getByRole('button', { name: 'Створити' }).click();

  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Рахунок');
  await expect(page.getByRole('button', { name: 'Рахунок.md', exact: true })).toBeVisible();
});

test('header title is the file name: Enter renames, Esc cancels, collision stays inline', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await createNote(page, 'Рахунок');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Рахунок');

  const title = page.getByLabel('Назва нотатки');
  await title.fill('Рахунки грудень');
  await title.press('Enter');
  await expect(page.getByRole('button', { name: 'Рахунки грудень.md', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Рахунки грудень/ })).toBeVisible();
  await expect(title).toHaveValue('Рахунки грудень');

  await title.fill('Випадкова назва');
  await title.press('Escape');
  await expect(title).toHaveValue('Рахунки грудень');
  await expect(page.getByRole('button', { name: 'Випадкова назва.md', exact: true })).toHaveCount(0);

  await createNote(page, 'Інша');
  await expect(title).toHaveValue('Інша');
  await title.fill('рахунки грудень');
  await title.press('Enter');
  await expect(page.getByRole('alert')).toContainText('вже є «Рахунки грудень.md»');
  await expect(title).toHaveValue('рахунки грудень');
  await title.press('Escape');
  await expect(title).toHaveValue('Інша');
});

test('folder create rejects Windows reserved names inline and move shows occupied destinations', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.getByLabel('Створити папку').click();
  const folderDialog = page.getByRole('dialog', { name: 'Створити папку' });
  await folderDialog.getByLabel('Назва папки').fill('CON');
  await expect(folderDialog.getByRole('alert')).toContainText('службова назва Windows');
  await expect(folderDialog.getByLabel('Назва папки')).toHaveValue('CON');
  await folderDialog.getByLabel('Назва папки').fill('Archive');
  await expect(folderDialog).toContainText('Буде створено: Archive');
  await folderDialog.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();

  await createNote(page, 'Рахунок');
  const entry = page.locator('.file-tree-entry').filter({
    has: page.getByRole('button', { name: 'Рахунок.md', exact: true }),
  });
  await entry.locator('.file-tree-more').click();
  await page.getByRole('menuitem', { name: 'Перемістити…' }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Перемістити «Рахунок.md»' });
  await moveDialog.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(moveDialog).toContainText('Буде: Archive/Рахунок.md');
  await moveDialog.getByRole('button', { name: 'Перемістити', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Рахунок.md', exact: true })).toBeVisible();

  await createNote(page, 'Рахунок');
  await page.getByRole('button', { name: 'Дії: Рахунок.md' }).first().click();
  await page.getByRole('menuitem', { name: 'Перемістити…' }).click();
  const occupiedDialog = page.getByRole('dialog', { name: 'Перемістити «Рахунок.md»' });
  await expect(occupiedDialog.getByRole('button', { name: /У цій папці вже є «Рахунок\.md»/ }))
    .toBeDisabled();
});
