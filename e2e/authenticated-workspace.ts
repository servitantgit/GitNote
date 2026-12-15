import type { Page } from '@playwright/test';

/** Give workspace-only browser tests a verified, deterministic GitHub identity. */
export async function authenticateTestUser(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('gitnotes.github.access-token')) {
      sessionStorage.setItem('gitnotes.github.access-token', 'playwright-test-token');
    }
  });
  await page.route('https://api.github.com/user', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      id: 900001,
      login: 'playwright-test-user',
      name: 'Playwright Test User',
      avatar_url: 'https://avatars.githubusercontent.com/u/900001',
    }),
  }));
}
