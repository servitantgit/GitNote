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

test('blocks HTML scripts and network by default, requiring explicit active-content permission', async ({ page }) => {
  await page.route('https://preview-egress.test/**', route => route.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: 'ok',
  }));
  const html = `<!doctype html>
<html>
  <body>
    <p id="preview-content">Sandbox preview loaded</p>
    <script>
      document.body.dataset.scriptRan = 'yes';
      window.print = () => { document.body.dataset.printRequested = 'yes'; };
      fetch('https://preview-egress.test/collect?payload=preview-content').catch(() => {});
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
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
  await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');

  const preview = page.frameLocator('[data-testid="sandboxed-html-preview"]');
  await expect(preview.locator('#preview-content')).toHaveText('Sandbox preview loaded');
  await expect(preview.locator('body')).not.toHaveAttribute('data-script-ran', 'yes');
  const safePolicy = await preview.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(safePolicy).toContain("script-src 'nonce-");
  expect(safePolicy).toContain("connect-src 'none'");

  const externalRequest = page.waitForRequest(request =>
    request.url() === 'https://preview-egress.test/collect?payload=preview-content',
  );
  await page.getByTestId('html-preview-active-content-toggle').click();
  await expect(preview.locator('body')).toHaveAttribute('data-script-ran', 'yes');
  await expect(preview.locator('body')).toHaveAttribute('data-parent-access', 'blocked');
  await externalRequest;

  await iframe.evaluate(element => element.contentWindow?.postMessage('gitnote:print', '*'));
  await expect(preview.locator('body')).toHaveAttribute('data-print-requested', 'yes');
  await expect(page.locator('body')).not.toHaveAttribute('data-gitnote-access', 'exposed');
});

test('updates the sandboxed HTML preview when its source is edited', async ({ page }) => {
  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'editable-preview.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!doctype html><html><body><p>Original preview</p></body></html>'),
  });

  await expect(page.getByTestId('sandboxed-html-preview')).toBeVisible();
  await page.getByRole('button', { name: 'Source', exact: true }).click().catch(() => undefined);
  const codeToggle = page.getByTestId('de-code-toggle');
  if (await codeToggle.count()) await codeToggle.click();
  const source = page.locator('.de-src-input');
  await expect(source).toBeVisible();
  await source.fill('<!doctype html><html><body><p>Updated preview</p></body></html>');

  const preview = page.frameLocator('[data-testid="sandboxed-html-preview"]');
  await expect(preview.locator('body')).toContainText('Updated preview');
});
