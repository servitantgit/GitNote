import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';
test('persists the initial active note tab across reload', async ({ page }) => {
  await openLocalWorkspace(page);
  const title = page.getByLabel('Назва нотатки');
  await expect(title).toBeVisible();

  await page.reload();

  await expect(title).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Відкриті документи' }).getByRole('tab')).toHaveCount(1);
});
