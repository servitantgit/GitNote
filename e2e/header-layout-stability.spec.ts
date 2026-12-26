import { expect, test, type Page } from '@playwright/test';

interface HeaderGeometry {
  topbarHeight: number;
  brandX: number;
  repoX: number;
  statusX: number;
  statusWidth: number;
  badgeSlotX: number;
  badgeSlotWidth: number;
  topActionsRight: number;
  documentHeaderHeight: number;
  saveButton: { x: number; y: number; width: number; height: number };
}

async function headerGeometry(page: Page): Promise<HeaderGeometry> {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right };
    };
    const topbar = box('.topbar');
    const documentHeader = box('.document-header');
    const saveButton = box('.document-actions .document-save-button');
    return {
      topbarHeight: topbar.height,
      brandX: box('.brand-mark').x,
      repoX: box('.repo-indicator').x,
      statusX: box('[data-testid="save-status"]').x,
      statusWidth: box('[data-testid="save-status"]').width,
      badgeSlotX: box('.unpublished-badge-slot').x,
      badgeSlotWidth: box('.unpublished-badge-slot').width,
      topActionsRight: box('.top-actions').right,
      documentHeaderHeight: documentHeader.height,
      saveButton: { x: saveButton.x, y: saveButton.y, width: saveButton.width, height: saveButton.height },
    };
  });
}

function expectStable(baseline: HeaderGeometry, current: HeaderGeometry, state: string) {
  const tolerance = 1;
  for (const key of Object.keys(baseline) as Array<keyof HeaderGeometry>) {
    if (key === 'saveButton') continue;
    expect(Math.abs(current[key] - baseline[key]), `${state}: ${key}`).toBeLessThanOrEqual(tolerance);
  }
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(current.saveButton[key] - baseline.saveButton[key]), `${state}: saveButton.${key}`)
      .toBeLessThanOrEqual(tolerance);
  }
}

async function mockGitHub(page: Page) {
  let head = 'head-1';
  let tree = 'tree-1';
  let files = [{ path: 'README.md', type: 'blob', sha: 'readme-1', size: 8, mode: '100644' }];
  let blobCounter = 0;
  await page.addInitScript(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-token'));
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({
      status, json: value, headers: { 'access-control-allow-origin': '*' },
    });
    if (url.pathname === '/user') {
      await json({ id: 1, login: 'owner', name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/1' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes') {
      await json({ id: 7, name: 'notes', full_name: 'owner/notes', private: true, default_branch: 'main', owner: { login: 'owner' } });
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: head } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await json({ object: { sha: head } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${head}`) {
      await json({ tree: { sha: tree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${tree}`) {
      await json({ tree: files });
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      const content = '# README';
      await json({ encoding: 'base64', content: Buffer.from(content).toString('base64'), size: content.length });
    } else if (url.pathname === '/repos/owner/notes/git/blobs' && method === 'POST') {
      blobCounter += 1;
      await json({ sha: `new-blob-${blobCounter}` });
    } else if (url.pathname === '/repos/owner/notes/git/trees' && method === 'POST') {
      await json({ sha: `tree-${blobCounter + 1}` });
    } else if (url.pathname === '/repos/owner/notes/git/commits' && method === 'POST') {
      await json({ sha: `head-${blobCounter + 1}`, html_url: 'https://github.com/owner/notes/commit/x' });
    } else if (url.pathname === '/repos/owner/notes/git/refs/heads/main' && method === 'PATCH') {
      head = `head-${blobCounter + 1}`;
      tree = `tree-${blobCounter + 1}`;
      await json({ ref: 'refs/heads/main', object: { sha: head } });
    } else {
      await json({ message: `Unexpected ${method} ${url.pathname}` }, 404);
    }
  });
}

async function createNote(page: Page, name: string) {
  const trigger = page.locator('.create-menu > button[aria-label="Створити"]');
  for (let attempt = 0; attempt < 3 && !(await trigger.isVisible().catch(() => false)); attempt += 1) {
    await page.getByRole('button', { name: 'Перемкнути навігацію' }).click();
    await trigger.waitFor({ state: 'visible', timeout: 2_000 }).catch(() => undefined);
  }
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const dialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await dialog.getByLabel('Назва нотатки').fill(name);
  await dialog.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByLabel('Назва нотатки', { exact: true })).toHaveValue(name);
}

async function closeMobileSidebar(page: Page, width: number) {
  if (width > 700) return;
  const backdrop = page.getByRole('button', { name: 'Закрити навігацію' });
  if (await backdrop.isVisible().catch(() => false)) {
    await backdrop.click({ position: { x: width - 10, y: 400 } });
    await expect(backdrop).toHaveCount(0);
  }
}

for (const width of [1440, 800, 390]) {
  test(`header and save button do not jump while a note is unsaved at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await mockGitHub(page);
    await page.goto('/app');
    await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
    await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);
    const readme = page.getByRole('button', { name: 'README.md', exact: true });
    for (let attempt = 0; attempt < 3 && !(await readme.isVisible().catch(() => false)); attempt += 1) {
      await page.getByRole('button', { name: 'Перемкнути навігацію' }).click();
      await readme.waitFor({ state: 'visible', timeout: 2_000 }).catch(() => undefined);
    }
    await readme.click();
    await expect(page.getByLabel('Назва нотатки', { exact: true })).toHaveValue('README');
    await expect(page.getByTestId('unpublished-badge')).toHaveCount(0);

    const clean = await headerGeometry(page);
    expect(clean.topActionsRight).toBeLessThanOrEqual(width + 1);

    // A new note with a long name: the unpublished badge appears.
    await createNote(page, 'Дуже довга назва нотатки про рахунки за грудень');
    await expect(page.getByTestId('unpublished-badge')).toBeVisible();
    expectStable(clean, await headerGeometry(page), 'created unsaved');

    // Typing cycles the save status text; nothing may move.
    await closeMobileSidebar(page, width);
    await page.locator('.cm-content').click();
    await page.keyboard.type('Привіт, це текст нотатки.');
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', /pending|saving|saved/);
    expectStable(clean, await headerGeometry(page), 'typing');

    // A second unpublished change changes the badge count, not its slot.
    await createNote(page, 'Друга нотатка');
    await expect(page.getByTestId('unpublished-badge')).toContainText('2');
    expectStable(clean, await headerGeometry(page), 'two unpublished changes');

    // Saving both notes removes the badge; the header stays put.
    await closeMobileSidebar(page, width);
    const saveButton = page.locator('.document-actions .document-save-button').first();
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(page.getByTestId('unpublished-badge')).toContainText('1', { timeout: 30_000 });
    expectStable(clean, await headerGeometry(page), 'one change saved');

    await page.getByRole('tab', { name: /Дуже довга назва/ }).click();
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(page.getByTestId('unpublished-badge')).toHaveCount(0, { timeout: 30_000 });
    expectStable(clean, await headerGeometry(page), 'all saved to GitHub');
  });
}
