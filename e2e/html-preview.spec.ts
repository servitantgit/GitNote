import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';

test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
  await page.goto('/app');
  await expect.poll(async () => {
    if (await page.getByRole('alert').count()) return 'error';
    if (await page.getByLabel('Назва нотатки').count()) return 'ready';
    return 'loading';
  }).toBe('ready');
});

test('blocks HTML scripts, network egress and form submission by default', async ({ page }) => {
  const egressRequests: string[] = [];
  await page.route('https://preview-egress.test/**', async route => {
    const url = new URL(route.request().url());
    egressRequests.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/redirect') {
      await route.fulfill({
        status: 302,
        headers: { location: 'https://preview-egress.test/collect?kind=redirected' },
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: 'ok',
    });
  });
  const html = `<!doctype html>
<html>
  <body>
    <p id="preview-content">Sandbox preview loaded</p>
    <img id="external-image" src="https://preview-egress.test/collect?kind=image" alt="external">
    <form action="https://preview-egress.test/collect?kind=form" method="post">
      <button type="submit">Submit external form</button>
    </form>
    <script>
      document.body.dataset.scriptRan = 'yes';
      window.print = () => { document.body.dataset.printRequested = 'yes'; };
      fetch('https://preview-egress.test/collect?kind=fetch').catch(() => {});
      fetch('https://preview-egress.test/redirect').catch(() => {});
      const xhr = new XMLHttpRequest();
      xhr.open('GET', 'https://preview-egress.test/collect?kind=xhr');
      xhr.send();
      try {
        parent.document.body.dataset.gitnoteAccess = 'exposed';
        document.body.dataset.parentAccess = 'allowed';
      } catch {
        document.body.dataset.parentAccess = 'blocked';
      }
    </script>
  </body>
</html>`;

  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'sandbox-check.html',
    mimeType: 'text/html',
    buffer: Buffer.from(html),
  });

  const iframe = page.getByTestId('sandboxed-html-preview');
  await expect(iframe).toBeVisible();
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-modals');
  await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');

  const preview = page.frameLocator('[data-testid="sandboxed-html-preview"]');
  await expect(preview.locator('#preview-content')).toHaveText('Sandbox preview loaded');
  await expect(preview.locator('body')).not.toHaveAttribute('data-script-ran', 'yes');
  const safePolicy = await preview.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(safePolicy).toContain("script-src 'nonce-");
  expect(safePolicy).toContain("connect-src 'none'");

  // The form is an independent egress path: form-action in a CSP meta element
  // is not enforced by browsers, so the safe iframe must not grant allow-forms.
  await preview.getByRole('button', { name: 'Submit external form' }).click();
  await page.waitForTimeout(250);
  expect(egressRequests).toEqual([]);

  await page.getByTestId('html-preview-active-content-toggle').click();
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
  await expect(preview.locator('body')).toHaveAttribute('data-script-ran', 'yes');
  await expect(preview.locator('body')).toHaveAttribute('data-parent-access', 'blocked');

  await iframe.evaluate(element => element.contentWindow?.postMessage('gitnote:print', '*'));
  await expect(preview.locator('body')).toHaveAttribute('data-print-requested', 'yes');
  await expect(page.locator('body')).not.toHaveAttribute('data-gitnote-access', 'exposed');

  await expect.poll(() => egressRequests).toEqual(expect.arrayContaining([
    '/collect?kind=fetch',
    '/collect?kind=xhr',
    '/collect?kind=image',
    '/collect?kind=redirect',
    '/collect?kind=redirected',
  ]));

  await preview.getByRole('button', { name: 'Submit external form' }).click();
  await expect.poll(() => egressRequests).toContain('/collect?kind=form');
});

test('updates the sandboxed HTML preview when its source is edited', async ({ page }) => {
  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'editable-preview.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!doctype html><html><body><p>Original preview</p></body></html>'),
  });

  await expect(page.getByTestId('sandboxed-html-preview')).toBeVisible();
  await page.getByTestId('de-code-toggle').click();
  const source = page.locator('.de-src-input');
  await expect(source).toBeVisible();
  await source.fill('<!doctype html><html><body><p>Updated preview</p></body></html>');

  const preview = page.frameLocator('[data-testid="sandboxed-html-preview"]');
  await expect(preview.locator('body')).toContainText('Updated preview');
});
