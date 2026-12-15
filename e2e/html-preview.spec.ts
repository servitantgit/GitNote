import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


test.beforeEach(async ({ page }) => {
  await page.goto('/app');
  await expect.poll(async () => {
    if (await page.getByRole('alert').count()) return 'error';
    if (await page.getByLabel('Назва нотатки').count()) return 'ready';
    return 'loading';
  }).toBe('ready');
});

test('renders HTML scripts in an opaque sandbox without access to GitNote', async ({ page }) => {
  const html = `<!doctype html>
<html>
  <body>
    <p id="preview-content">Sandbox preview loaded</p>
    <script>
      document.body.dataset.scriptRan = 'yes';
      window.print = () => { document.body.dataset.printRequested = 'yes'; };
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
  await expect(preview.locator('body')).toHaveAttribute('data-script-ran', 'yes');
  await expect(preview.locator('body')).toHaveAttribute('data-parent-access', 'blocked');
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
  await page.getByTestId('de-code-toggle').click();
  const source = page.locator('.de-src-input');
  await expect(source).toBeVisible();
  await source.fill('<!doctype html><html><body><p>Updated preview</p></body></html>');

  const preview = page.frameLocator('[data-testid="sandboxed-html-preview"]');
  await expect(preview.locator('body')).toContainText('Updated preview');
});
