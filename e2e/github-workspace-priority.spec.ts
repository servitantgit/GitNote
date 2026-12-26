import { expect, test, type Page } from '@playwright/test';
import { mockOAuthHandoff } from './authenticated-workspace';

async function mockGitHub(page: Page, state: { remoteVersion: number }) {
  await page.route('https://api.github.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
          'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
        },
      });
      return;
    }
    const url = new URL(route.request().url());
    const fulfillJson = (json: unknown, status = 200) => route.fulfill({
      status, json, headers: { 'access-control-allow-origin': '*' },
    });
    const head = state.remoteVersion === 1 ? 'head-1' : 'head-2';
    const tree = state.remoteVersion === 1 ? 'tree-1' : 'tree-2';
    if (url.pathname === '/user') {
      await fulfillJson({ id: 12345, login: 'owner', name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      }]);
    } else if (url.pathname === '/repos/owner/notes') {
      await fulfillJson({
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      });
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: head } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: head } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${head}`) {
      await fulfillJson({ tree: { sha: tree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${tree}`) {
      const files = [{ path: 'main.md', type: 'blob', sha: 'main-blob', size: 13, mode: '100644' }];
      if (state.remoteVersion > 1) {
        files.push({ path: 'remote-new.md', type: 'blob', sha: 'remote-new-blob', size: 15, mode: '100644' });
      }
      await fulfillJson({ tree: files });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/main-blob') {
      const content = Buffer.from('# GitHub main').toString('base64');
      await fulfillJson({ encoding: 'base64', content, size: 13 });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/remote-new-blob') {
      const content = Buffer.from('# Remote new').toString('base64');
      await fulfillJson({ encoding: 'base64', content, size: 15 });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });
}

test('GitHub is primary after sign-in and reload; local is explicit and preserved', async ({ page }) => {
  test.setTimeout(120_000);
  const state = { remoteVersion: 1 };
  await mockOAuthHandoff(page);
  await mockGitHub(page, state);

  // Signed-out cold launch is the GitHub-first gate; local data remains
  // available only after an explicit choice and is real persistent data.
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('workspace-file-tree')).toHaveCount(0);
  await page.getByRole('button', { name: 'Відкрити локальний простір' }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('Локальний робочий простір');
  await page.getByLabel('Назва нотатки').fill('Локальна нотатка');
  await page.locator('.cm-content').fill('# Локальні дані');
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');
  // Header rename is async; navigating away mid-rename would abort it.
  await expect(page.getByRole('button', { name: 'Локальна нотатка.md', exact: true })).toBeVisible();

  // Fresh sign-in with no connected repository lands in picker/create, not local.
  await page.goto('/?oauth=1#gh_handoff=test-token');
  await expect(page).toHaveURL('/app');
  const picker = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(picker).toBeVisible();
  await expect(page.getByTestId('active-repository-label')).toContainText('Оберіть репозиторій GitHub');
  await expect(page.getByTestId('active-repository-label')).not.toContainText('Локальний');
  await expect(page.getByLabel('Назва нотатки')).toHaveCount(0);
  const createRepository = picker.getByRole('button', { name: 'Створити новий приватний репозиторій' });
  const searchRepository = picker.getByRole('searchbox', { name: 'Пошук репозиторіїв' });
  const githubRepository = picker.getByRole('button', { name: 'Відкрити owner/notes', exact: true });
  const localWorkspace = picker.getByRole('button', { name: 'Відкрити локальний робочий простір' });
  for (const githubOption of [createRepository, searchRepository, githubRepository]) {
    expect(await githubOption.evaluate((element, local) => Boolean(
      element.compareDocumentPosition(local as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ), await localWorkspace.elementHandle())).toBe(true);
  }
  await expect(localWorkspace).toContainText('додатково');

  await githubRepository.click();
  await expect(page.getByTestId('active-repository-label')).toContainText('notes');
  await expect(page.getByRole('button', { name: 'main.md', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'main.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# GitHub main');
  await page.waitForLoadState('networkidle');

  // Explicit local switch preserves the note/tab and autosaved local edits
  // do not become a GitHub badge or a lingering modified marker.
  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('Локальний робочий простір');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Локальна нотатка');
  await page.locator('.cm-content').fill('# Локальні дані\n\nЩе один рядок');
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');
  await expect(page.getByTestId('unpublished-badge')).toHaveCount(0);
  const localFile = page.getByRole('button', { name: 'Локальна нотатка.md', exact: true });
  await expect(localFile.locator('.file-tree-change-status')).toHaveCount(0);

  // Signed-in reload resets priority to GitHub and auto-refreshes it, even
  // though local was explicitly active before reload.
  state.remoteVersion = 2;
  await page.reload();
  await expect(page.getByTestId('active-repository-label')).toContainText('notes');
  await expect(page.getByRole('button', { name: 'remote-new.md', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Локальна нотатка' })).toBeVisible();

  // The preserved local tab is itself an explicit switch back to local.
  await page.getByRole('tab', { name: 'Локальна нотатка' }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('Локальний робочий простір');
  await expect(page.locator('.cm-content')).toContainText('Ще один рядок');

  // Unchanged/autosaved local content is not unsaved work on GitHub logout.
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Вийти з GitHub' }).click();
  const logoutDialog = page.getByRole('dialog', { name: 'Вийти з GitHub?' });
  await expect(logoutDialog).toContainText('Завершити сеанс GitHub?');
  await expect(logoutDialog).not.toContainText('Локальна нотатка');
  await expect(logoutDialog).not.toContainText('Незбережені локальні правки');
  await page.evaluate(() => { (window as unknown as { __beforeLogout?: boolean }).__beforeLogout = true; });
  await logoutDialog.getByRole('button', { name: 'Вийти з GitHub' }).click();
  await expect(page).toHaveURL('/app');
  await expect.poll(async () => {
    try {
      return await page.evaluate(() => (window as unknown as { __beforeLogout?: boolean }).__beforeLogout);
    } catch {
      return true; // navigation still in flight
    }
  }).toBeUndefined();
  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('workspace-file-tree')).toHaveCount(0);
  await page.getByRole('button', { name: 'Відкрити локальний простір' }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('Локальний робочий простір');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Локальна нотатка');
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');

  // Fresh sign-in again resets priority. GitHub logout cleared its cache, so
  // the honest landing is picker/create; closing it does not reveal local.
  await page.goto('/?oauth=2#gh_handoff=test-token');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByTestId('active-repository-label')).toContainText('Оберіть репозиторій GitHub');
  await page.getByRole('button', { name: 'Закрити репозиторії GitHub' }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('Оберіть репозиторій GitHub');
  await expect(page.getByLabel('Назва нотатки')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Локальна нотатка');
});

test('logout names GitHub-unpublished and genuinely unsaved local edits separately', async ({ page }) => {
  const state = { remoteVersion: 1 };
  await mockOAuthHandoff(page);
  await mockGitHub(page, state);
  await page.goto('/?oauth=1#gh_handoff=test-token');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await page.getByRole('button', { name: 'main.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# GitHub main');
  await page.waitForLoadState('networkidle');
  await page.locator('.cm-content').fill('# GitHub draft');
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');
  await expect(page.getByTestId('unpublished-badge')).toBeVisible();

  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await page.getByRole('button', { name: 'Демонстраційна вкладка.md', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Вийти з GitHub' }).click();
  let logoutDialog = page.getByRole('dialog', { name: 'Вийти з GitHub?' });
  await expect(logoutDialog).toContainText('Змін ще не збережено на GitHub: 1.');
  await expect(logoutDialog).toContainText('main.md');
  await expect(logoutDialog).not.toContainText('Демонстраційна вкладка');
  await expect(logoutDialog).not.toContainText('Незбережені локальні правки');
  await logoutDialog.getByRole('button', { name: 'Скасувати' }).click();

  // Freeze the autosave timer so this edit genuinely exists only in-window.
  await page.clock.install({ time: Date.now() });
  await page.locator('.cm-content').fill('# Локальна правка тільки у вікні');
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Вийти з GitHub' }).click();
  logoutDialog = page.getByRole('dialog', { name: 'Вийти з GitHub?' });
  await expect(logoutDialog).toContainText('локальні правки, які ще не збережено навіть у цьому браузері');
  await expect(logoutDialog).toContainText('Незбережені локальні правки:');
  await expect(logoutDialog).toContainText('Демонстраційна вкладка');
  await expect(logoutDialog).toContainText('main.md');
  await logoutDialog.getByRole('button', { name: 'Скасувати' }).click();
  await page.clock.runFor(1_000);
});
