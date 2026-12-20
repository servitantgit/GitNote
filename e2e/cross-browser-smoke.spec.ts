import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


test('opens, saves and restores a Markdown note through IndexedDB', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByText('GitNotes', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.workspace-file-tree')).toBeVisible();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await expect(page.getByRole('tab', { name: 'Source' })).toHaveAttribute('aria-selected', 'true');

  const title = 'Cross-browser smoke note';
  await page.getByLabel('Назва нотатки').fill(title);
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+A');
  await editor.pressSequentially('# Cross-browser persistence\n\nIndexedDB smoke check.');
  await expect(editor).toContainText('Cross-browser persistence');
  await expect(editor).toContainText('IndexedDB smoke check.');
  const saveButton = page.locator('.document-header:not(.binary-document-header) .document-save-button');
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect.poll(async () => page.evaluate(async expectedTitle => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const note = (await database.notes.toArray()).find(item => item.title === expectedTitle);
    return note?.content ?? null;
  }, title)).toContain('IndexedDB smoke check.');

  await page.reload();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue(title);
  await expect(page.locator('.cm-content')).toContainText('Cross-browser persistence');
  await expect(page.locator('.cm-content')).toContainText('IndexedDB smoke check.');
});
