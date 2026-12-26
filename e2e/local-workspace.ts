import type { Page } from '@playwright/test';

/** Cold signed-out /app is the GitHub-first gate; local requires this click. */
export async function openLocalWorkspace(page: Page): Promise<void> {
  await page.goto('/app');
  await page.getByRole('button', { name: 'Відкрити локальний простір' }).click();
}
