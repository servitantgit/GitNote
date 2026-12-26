import { expect, test } from '@playwright/test';

test('signed-out cold launch shows GitHub login first and local only by explicit choice', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');

  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible();
  const githubLogin = page.getByRole('link', { name: 'Увійти через GitHub' });
  const localWorkspace = page.getByRole('button', { name: 'Відкрити локальний простір' });
  await expect(githubLogin).toHaveAttribute('href', '/auth/login');
  await expect(localWorkspace).toBeVisible();
  await expect(page.getByText(/файли залишаються тільки в цьому браузері на цьому пристрої/)).toBeVisible();
  await expect(page.getByTestId('workspace-file-tree')).toHaveCount(0);
  expect(await githubLogin.evaluate((element, local) => Boolean(
    element.compareDocumentPosition(local as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
  ), await localWorkspace.elementHandle())).toBe(true);

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);

  await localWorkspace.click();
  await expect(page.getByTestId('workspace-file-tree')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('Локальний робочий простір');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await page.locator('.cm-content').fill('# Збережено локально');
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');
  await page.getByLabel('Назва нотатки').fill('Локальна нотатка після вибору');
  await page.getByLabel('Назва нотатки').press('Enter');
  await expect(page.getByRole('button', { name: 'Локальна нотатка після вибору.md', exact: true })).toBeVisible();

  // Reload is the same browser session: do not trap the user at the gate.
  await page.reload();
  await expect(page.getByTestId('workspace-file-tree')).toBeVisible();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Локальна нотатка після вибору');

  // A new page has a new sessionStorage session, like a cold PWA launch:
  // the gate returns, while the explicitly opened local data is preserved.
  const coldPage = await context.newPage();
  await coldPage.goto('/app');
  await expect(coldPage.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible();
  await expect(coldPage.getByTestId('workspace-file-tree')).toHaveCount(0);
  await coldPage.getByRole('button', { name: 'Відкрити локальний простір' }).click();
  await expect(coldPage.getByLabel('Назва нотатки')).toHaveValue('Локальна нотатка після вибору');
  await expect(coldPage.locator('.cm-content')).toContainText('# Збережено локально');
  await coldPage.close();
});
