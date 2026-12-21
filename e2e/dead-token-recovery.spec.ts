import { expect, test } from '@playwright/test';

test('a dead stored token clears the session and returns to sign-in without the error gate', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('dead-token-seeded')) {
      sessionStorage.setItem('dead-token-seeded', '1');
      sessionStorage.setItem('gitnotes.github.access-token', 'dead-token');
    }
  });
  await page.route('https://api.github.com/user', async route => {
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ message: 'Bad credentials' }),
    });
  });

  await page.goto('/app');

  // Lands on the sign-in page, never on the identity error gate.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Bad credentials')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Повернутися до входу' })).toHaveCount(0);
  const storedToken = await page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'));
  expect(storedToken).toBeNull();
});
