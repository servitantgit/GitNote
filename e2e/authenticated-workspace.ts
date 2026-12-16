import type { Page } from '@playwright/test';

/** Give workspace-only browser tests a verified, deterministic GitHub identity. */
export async function authenticateTestUser(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('gitnotes.github.access-token')) {
      sessionStorage.setItem('gitnotes.github.access-token', 'playwright-test-token');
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
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        id: 900001,
        login: 'playwright-test-user',
        name: 'Playwright Test User',
        avatar_url: 'https://avatars.githubusercontent.com/u/900001',
      }),
    });
  });
}
