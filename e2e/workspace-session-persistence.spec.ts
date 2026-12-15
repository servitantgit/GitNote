import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


test('persists the initial active note tab across reload', async ({ page }) => {
  await page.goto('/app');
  const title = page.getByLabel('Назва нотатки');
  await expect(title).toBeVisible();

  await page.reload();

  await expect(title).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Відкриті документи' }).getByRole('tab')).toHaveCount(1);
});
