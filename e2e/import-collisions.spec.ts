import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

test('picker import collision asks before writing and keep-both reports the final path', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const input = page.getByLabel('Файл для імпорту');
  const file = {
    name: 'звіт.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('перша версія'),
  };
  await input.setInputFiles(file);
  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'звіт.txt', exact: true })).toBeVisible();

  await input.setInputFiles({ ...file, buffer: Buffer.from('друга версія') });
  const dialog = page.getByRole('dialog', { name: 'Файли вже існують' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Documents/звіт.txt');
  await expect(dialog).toContainText('Нічого ще не записано');
  await dialog.getByRole('button', { name: 'Залишити обидва' }).click();

  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'звіт (2).txt', exact: true })).toBeVisible();
  await expect(page.locator('.storage-notice')).toContainText(
    'Залишено обидва: Documents/звіт.txt → Documents/звіт (2).txt',
  );
});
