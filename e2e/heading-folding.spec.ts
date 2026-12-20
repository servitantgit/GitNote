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

async function createNote(page: import('@playwright/test').Page) {
  const tabs = page.getByRole('tab');
  const previousTabCount = await tabs.count();
  const trigger = page.locator('.create-menu > button[aria-label="Створити"]');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await dialog.getByLabel('Назва файлу').fill('Без назви');
  await dialog.getByRole('button', { name: 'Створити' }).click();
  await expect(tabs).toHaveCount(previousTabCount + 1);
}

test('folds an ATX heading section through nested headings but stops at the next peer heading', async ({ page }) => {
  await createNote(page);
  const markdown = [
    '# Main',
    'Main introduction',
    '## Section',
    'Section body',
    '### Nested section',
    'Nested body',
    '## Next section',
    'Next section body',
    '# Final section',
    'Final body',
  ].join('\n');
  const editor = page.locator('.cm-content');
  await editor.fill(markdown);

  const marker = page.locator('.cm-foldGutter .cm-gutterElement').nth(2);
  await expect(marker).toBeVisible();
  await marker.click();

  await expect(page.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await expect(editor).not.toContainText('Section body');
  await expect(editor).not.toContainText('Nested section');
  await expect(editor).toContainText('## Next section');
  await expect(editor).toContainText('# Final section');

  await page.locator('.cm-foldPlaceholder').click();
  await expect(editor).toContainText('Section body');
  await expect(editor).toContainText('Nested body');
});

test('folds Setext heading sections and treats fenced-code headings as code', async ({ page }) => {
  await createNote(page);
  const markdown = [
    'Document title',
    '===============',
    'Title body',
    '',
    'Section',
    '-------',
    'Section body',
    '~~~md',
    '## Not a real heading',
    '~~~',
    '',
    'Next section',
    '-------------',
    'Next body',
  ].join('\n');
  const editor = page.locator('.cm-content');
  await editor.fill(markdown);

  const marker = page.locator('.cm-foldGutter .cm-gutterElement').nth(2);
  await expect(marker).toBeVisible();
  await marker.click();

  await expect(page.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await expect(editor).not.toContainText('Section body');
  await expect(editor).not.toContainText('Not a real heading');
  await expect(editor).toContainText('Next section');
  await page.locator('.cm-foldPlaceholder').click();
  await expect(editor).toContainText('Section body');
  await expect(editor).toContainText('Not a real heading');
});
