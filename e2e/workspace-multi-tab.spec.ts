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

async function storedNoteContent(page: Page, title: string): Promise<string | null> {
  return page.evaluate(async noteTitle => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const note = (await database.notes.toArray()).find(item => item.title === noteTitle);
    return note?.content ?? null;
  }, title);
}

test('a stale window cannot silently overwrite a newer note version', async ({ context }) => {
  const first = await context.newPage();
  await authenticateTestUser(first);
  await first.goto('/app');
  await expect(first.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const second = await context.newPage();
  await authenticateTestUser(second);
  await second.goto('/app');
  await expect(second.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await createNote(first, 'Спільна нотатка');
  await expect(second.getByRole('tab', { name: 'Спільна нотатка' })).toBeVisible();
  await second.reload();
  await second.getByRole('tab', { name: 'Спільна нотатка' }).click();
  await expect(second.getByLabel('Назва нотатки')).toHaveValue('Спільна нотатка');

  await first.getByRole('tab', { name: 'Спільна нотатка' }).click();
  await expect(first.getByLabel('Назва нотатки')).toHaveValue('Спільна нотатка');
  await first.locator('.cm-content:visible').fill('Версія першого вікна');
  await expect.poll(() => storedNoteContent(first, 'Спільна нотатка')).toBe('Версія першого вікна');

  await second.locator('.cm-content:visible').fill('Версія другого вікна');
  const dialog = second.getByRole('dialog', { name: 'Документ змінено в іншому вікні' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Версія першого вікна');
  await expect(dialog).toContainText('Версія другого вікна');
  // Nothing was overwritten while the user decides.
  await expect.poll(() => storedNoteContent(second, 'Спільна нотатка')).toBe('Версія першого вікна');

  await dialog.getByRole('button', { name: 'Вирішити пізніше' }).click();
  await expect(second.getByRole('button', { name: 'Вибрати версію' })).toBeVisible();
  await expect.poll(() => storedNoteContent(second, 'Спільна нотатка')).toBe('Версія першого вікна');

  await second.getByRole('button', { name: 'Вибрати версію' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Залишити мою версію' }).click();
  await expect.poll(() => storedNoteContent(second, 'Спільна нотатка'), { timeout: 15_000 }).toBe('Версія другого вікна');
  await expect(second.getByRole('button', { name: 'Вибрати версію' })).toHaveCount(0);

  // Reverse choice: take the other window's version, local edits are dropped.
  // First window reloads to pick up the version second window just saved.
  await first.reload();
  await first.getByRole('tab', { name: 'Спільна нотатка' }).click();
  await expect(first.getByLabel('Назва нотатки')).toHaveValue('Спільна нотатка');
  await first.locator('.cm-content:visible').fill('Ще новіша перша версія');
  await expect.poll(() => storedNoteContent(first, 'Спільна нотатка'), { timeout: 15_000 }).toBe('Ще новіша перша версія');
  await second.locator('.cm-content:visible').fill('Друга спроба');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Взяти версію з іншого вікна' }).click();
  await expect(second.locator('.cm-content:visible')).toContainText('Ще новіша перша версія');
  await expect.poll(() => storedNoteContent(second, 'Спільна нотатка')).toBe('Ще новіша перша версія');
});

test('a stale window cannot silently overwrite a newer TXT document', async ({ context }) => {
  const first = await context.newPage();
  await authenticateTestUser(first);
  await first.goto('/app');
  await expect(first.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const second = await context.newPage();
  await authenticateTestUser(second);
  await second.goto('/app');
  await expect(second.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  const chooserPromise = first.waitForEvent('filechooser');
  await first.getByRole('button', { name: 'Імпортувати документ' }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: 'Shared.txt', mimeType: 'text/plain', buffer: Buffer.from('початковий текст') });
  await expect(first.getByTestId('text-document-editor')).toHaveValue('початковий текст');

  await second.getByRole('tab', { name: 'Shared.txt' }).click();
  await expect(second.getByTestId('text-document-editor')).toHaveValue('початковий текст');

  const storedText = () => first.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const document = (await database.binaryDocuments.toArray()).find(item => item.title === 'Shared.txt');
    return document ? document.content.text() : null;
  });

  await first.getByTestId('text-document-editor').fill('текст першого вікна');
  await first.locator('.binary-document-header .document-save-button').click();
  await expect.poll(storedText).toBe('текст першого вікна');

  await second.getByTestId('text-document-editor').fill('текст другого вікна');
  await second.locator('.binary-document-header .document-save-button').click();
  const dialog = second.getByRole('dialog', { name: 'Документ змінено в іншому вікні' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('текст першого вікна');
  await expect(dialog).toContainText('текст другого вікна');
  await expect.poll(storedText).toBe('текст першого вікна');

  await dialog.getByRole('button', { name: 'Взяти версію з іншого вікна' }).click();
  await expect(second.getByTestId('text-document-editor')).toHaveValue('текст першого вікна');
  await expect.poll(storedText).toBe('текст першого вікна');
});
