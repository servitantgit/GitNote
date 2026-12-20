import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


test('workspace chrome has a clear visual hierarchy on desktop', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const chrome = await page.evaluate(() => {
    const activeTab = document.querySelector<HTMLElement>('.document-tab.active')!;
    const tabs = document.querySelector<HTMLElement>('.document-tabs')!;
    const noteHeader = document.querySelector<HTMLElement>('.document-header:not(.binary-document-header)')!;
    const repository = document.querySelector<HTMLElement>('.repo-indicator')!;
    const accentProbe = document.createElement('span');
    accentProbe.style.color = 'var(--accent)';
    document.body.appendChild(accentProbe);
    const accentColor = getComputedStyle(accentProbe).color;
    accentProbe.remove();
    return {
      tabAccentWidth: getComputedStyle(activeTab).borderTopWidth,
      tabAccentColor: getComputedStyle(activeTab).borderTopColor,
      accentColor,
      tabStripBackground: getComputedStyle(tabs).backgroundColor,
      noteHeaderBackground: getComputedStyle(noteHeader).backgroundColor,
      repositoryBackground: getComputedStyle(repository).backgroundColor,
    };
  });

  expect(chrome.tabAccentWidth).toBe('2px');
  expect(chrome.tabAccentColor).toBe(chrome.accentColor);
  expect(chrome.tabStripBackground).not.toBe(chrome.noteHeaderBackground);
  expect(chrome.repositoryBackground).not.toBe(chrome.tabStripBackground);
  await testInfo.attach('workspace-chrome-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('desktop workspace presents a clear file navigation and document surface', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const repositoryPicker = page.getByRole('button', { name: 'Активний репозиторій' });
  await expect(repositoryPicker).toContainText('Локальний робочий простір');
  await expect(repositoryPicker).toBeVisible();

  await expect(page.locator('.topbar')).toHaveCSS('height', '64px');
  await expect(page.locator('.sidebar')).toHaveCSS('width', '260px');
  await expect(page.getByRole('tab', { name: 'Файли' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.document-tabs')).toBeVisible();
  await expect(page.locator('.editor-frame')).toHaveCSS('border-radius', '14px');
  await expect(page.locator('.workspace-file-tree')).toBeVisible();
});


test('desktop sidebar collapses, restores, resizes by dragging and remembers its width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const sidebar = page.locator('.sidebar');
  const toggle = page.getByRole('button', { name: 'Перемкнути навігацію' });
  await expect(sidebar).toHaveCSS('width', '260px');
  await expect(toggle).toHaveAttribute('title', 'Згорнути бічну панель');

  await toggle.click();
  await expect(sidebar).toHaveCount(0);
  await expect(toggle).toHaveAttribute('title', 'Розгорнути бічну панель');
  await expect(page.locator('.document-area')).toBeVisible();

  await toggle.click();
  await expect(sidebar).toBeVisible();
  const resizeHandle = page.getByRole('separator', { name: 'Змінити ширину бічної панелі' });
  await expect(resizeHandle).toHaveAttribute('aria-valuenow', '260');
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  const startX = handleBox!.x + handleBox!.width / 2;
  const centerY = handleBox!.y + handleBox!.height / 2;
  await page.mouse.move(startX, centerY);
  await page.mouse.down();
  await page.mouse.move(startX + 90, centerY, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(350);
  await expect(resizeHandle).toHaveAttribute('aria-valuenow', '350');
  await page.reload();
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();
  await expect.poll(async () => (await page.locator('.sidebar').boundingBox())?.width).toBe(350);
});

test('mobile workspace keeps navigation controls available without horizontal page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const navigationToggle = page.getByRole('button', { name: 'Перемкнути навігацію' });
  await expect(navigationToggle).toBeVisible();
  await expect(page.locator('.sidebar')).toBeVisible();
  const navigationBackdrop = page.getByRole('button', { name: 'Закрити навігацію' });
  await expect(navigationBackdrop).toBeVisible();
  await navigationBackdrop.click({ position: { x: 350, y: 400 } });
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await expect(navigationBackdrop).toHaveCount(0);
  await navigationToggle.click();
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('.document-area')).toBeVisible();
  const dimensions = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    return {
      viewport,
      page: document.documentElement.scrollWidth,
      overflowingElements: Array.from(document.querySelectorAll<HTMLElement>('*'))
        .map(element => ({
          tag: element.tagName,
          className: String(element.className),
          ariaLabel: element.getAttribute('aria-label'),
          text: (element.textContent ?? '').trim().slice(0, 40),
          parent: element.parentElement?.tagName + '.' + String(element.parentElement?.className),
          grandparent: element.parentElement?.parentElement?.tagName + '.' + String(element.parentElement?.parentElement?.className),
          left: element.getBoundingClientRect().left,
          right: element.getBoundingClientRect().right,
          width: element.getBoundingClientRect().width,
        }))
        .filter(element => element.right > viewport + 0.5)
        .slice(0, 12),
    };
  });
  expect(dimensions.page, JSON.stringify(dimensions.overflowingElements)).toBeLessThanOrEqual(dimensions.viewport);
});


test('Preview uses a readable text measure without changing Live layout', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  await page.getByRole('tab', { name: 'Preview' }).click();
  const preview = page.locator('.markdown-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveClass(/reading-mode/);

  const readingLayout = await preview.evaluate(element => {
    const paragraph = document.createElement('p');
    paragraph.textContent = Array.from({ length: 100 }, () => 'Readable text block').join(' ');
    const table = document.createElement('table');
    table.innerHTML = '<tbody><tr><td>Full-width table</td></tr></tbody>';
    const code = document.createElement('pre');
    code.textContent = 'const fullWidthCodeBlock = true;';
    element.replaceChildren(paragraph, table, code);

    const previewRect = element.getBoundingClientRect();
    const previewStyle = getComputedStyle(element);
    const contentLeft = previewRect.left + element.clientLeft + parseFloat(previewStyle.paddingLeft);
    const contentWidth = element.clientWidth - parseFloat(previewStyle.paddingLeft) - parseFloat(previewStyle.paddingRight);
    const paragraphRect = paragraph.getBoundingClientRect();

    return {
      paragraphWidth: paragraphRect.width,
      contentWidth,
      paragraphCenterOffset: Math.abs((paragraphRect.left + paragraphRect.width / 2) - (contentLeft + contentWidth / 2)),
      tableMaxWidth: getComputedStyle(table).maxWidth,
      codeMaxWidth: getComputedStyle(code).maxWidth,
    };
  });

  expect(readingLayout.paragraphWidth).toBeLessThan(readingLayout.contentWidth);
  expect(readingLayout.paragraphCenterOffset).toBeLessThan(1);
  expect(readingLayout.tableMaxWidth).toBe('100%');
  expect(readingLayout.codeMaxWidth).toBe('none');

  await page.getByRole('tab', { name: 'Live' }).click();
  await expect(preview).toBeVisible();
  await expect(preview).not.toHaveClass(/reading-mode/);
  await expect(page.locator('.source-editor')).toBeVisible();
});


test('compact density keeps the mobile navigation aligned below the top bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Налаштування' }).click();
  const settings = page.getByRole('dialog', { name: 'Налаштування' });
  await settings.getByLabel('Щільність інтерфейсу').selectOption('compact');
  await settings.getByRole('button', { name: 'Закрити налаштування' }).click();

  const alignment = await page.evaluate(() => {
    const topbar = document.querySelector('.topbar')!;
    const sidebar = document.querySelector('.sidebar')!;
    return {
      topbarHeight: topbar.getBoundingClientRect().height,
      sidebarTop: sidebar.getBoundingClientRect().top,
      topbarBottom: topbar.getBoundingClientRect().bottom,
    };
  });
  expect(alignment.topbarHeight).toBe(58);
  expect(alignment.sidebarTop).toBe(alignment.topbarBottom);
});


test('storage error alert follows light, dark and OLED theme colors', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const themes = [
    { name: 'light', background: 'rgb(255, 245, 245)', text: 'rgb(156, 41, 41)', border: 'rgb(229, 183, 183)' },
    { name: 'dark', background: 'rgb(58, 32, 36)', text: 'rgb(255, 215, 215)', border: 'rgb(106, 52, 60)' },
    { name: 'black', background: 'rgb(40, 22, 25)', text: 'rgb(255, 191, 197)', border: 'rgb(91, 48, 56)' },
  ];

  for (const theme of themes) {
    await page.evaluate(name => {
      document.documentElement.dataset.theme = name;
      const shell = document.querySelector('.app-shell');
      const alert = document.createElement('div');
      alert.className = 'storage-error';
      alert.setAttribute('role', 'alert');
      alert.textContent = 'Не вдалося зберегти зміни.';
      shell!.insertBefore(alert, shell!.querySelector('.workspace'));
    }, theme.name);

    const alert = page.getByRole('alert');
    await expect(alert).toHaveCSS('background-color', theme.background);
    await expect(alert).toHaveCSS('color', theme.text);
    await expect(alert).toHaveCSS('border-top-color', theme.border);
    await testInfo.attach(`storage-error-${theme.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await alert.evaluate(element => element.remove());
  }
});


test('empty workspace offers a direct path to create a note', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.getByRole('button', { name: 'Закрити вкладку' }).click();
  const emptyState = page.getByRole('region', { name: 'Немає відкритого документа' });
  await expect(emptyState).toBeVisible();
  await expect(emptyState.getByText('Оберіть файл у списку або створіть нову нотатку.')).toBeVisible();
  await expect(emptyState.getByRole('button', { name: 'Створити нотатку' })).toBeVisible();
  await testInfo.attach('workspace-empty-state', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  await emptyState.getByRole('button', { name: 'Створити нотатку' }).click();
  const createDialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await createDialog.getByLabel('Назва файлу').fill('Без назви');
  await createDialog.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Без назви');
  await expect(page.getByRole('tab', { name: /Без назви/ })).toHaveAttribute('aria-selected', 'true');
});


test('narrow mobile top bar stays compact and document tabs scroll independently', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const sidebar = page.locator('.sidebar');
  for (let index = 0; index < 4; index += 1) {
    await sidebar.getByRole('button', { name: 'Створити', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
    const createDialog = page.getByRole('dialog', { name: 'Створити нотатку' });
    const noteName = `Без назви ${index + 1}`;
    await createDialog.getByLabel('Назва файлу').fill(noteName);
    await createDialog.getByRole('button', { name: 'Створити' }).click();
    await expect(page.getByLabel('Назва нотатки')).toHaveValue(noteName);
  }

  const layout = await page.evaluate(() => {
    const topbar = document.querySelector('.topbar')!;
    const tabs = document.querySelector('.document-tabs')!;
    const viewportWidth = document.documentElement.clientWidth;
    const topbarRect = topbar.getBoundingClientRect();
    const controls = Array.from(topbar.querySelectorAll('.mobile-toggle, .brand-mark, .brand-name, .repo-indicator, .top-actions'));
    return {
      viewportWidth,
      pageWidth: document.documentElement.scrollWidth,
      overflowingElements: Array.from(document.querySelectorAll<HTMLElement>('*'))
        .map(element => ({
          tag: element.tagName,
          className: String(element.className),
          ariaLabel: element.getAttribute('aria-label'),
          text: (element.textContent ?? '').trim().slice(0, 40),
          parent: element.parentElement?.tagName + '.' + String(element.parentElement?.className),
          grandparent: element.parentElement?.parentElement?.tagName + '.' + String(element.parentElement?.parentElement?.className),
          left: element.getBoundingClientRect().left,
          right: element.getBoundingClientRect().right,
          width: element.getBoundingClientRect().width,
        }))
        .filter(element => element.right > viewportWidth + 0.5)
        .slice(0, 12),
      topbarWidth: topbar.scrollWidth,
      topbarClientWidth: topbar.clientWidth,
      controlsInsideTopbar: controls.every(control => {
        const rect = control.getBoundingClientRect();
        return rect.left >= topbarRect.left && rect.right <= topbarRect.right + 1;
      }),
      tabsClientWidth: tabs.clientWidth,
      tabsScrollWidth: tabs.scrollWidth,
    };
  });

  expect(layout.pageWidth, JSON.stringify(layout.overflowingElements)).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.topbarWidth).toBeLessThanOrEqual(layout.topbarClientWidth);
  expect(layout.controlsInsideTopbar).toBe(true);
  expect(layout.tabsScrollWidth).toBeGreaterThan(layout.tabsClientWidth);

  const activeTabVisibility = await page.locator('.document-tabs').evaluate(element => {
    const activeTab = element.querySelector<HTMLElement>('.document-tab.active');
    if (!activeTab) return null;
    const tabsRect = element.getBoundingClientRect();
    const activeRect = activeTab.getBoundingClientRect();
    return {
      scrollOffset: element.scrollLeft,
      fullyVisible: activeRect.left >= tabsRect.left - 1 && activeRect.right <= tabsRect.right + 1,
    };
  });
  expect(activeTabVisibility).not.toBeNull();
  expect(activeTabVisibility!.scrollOffset).toBeGreaterThan(0);
  expect(activeTabVisibility!.fullyVisible).toBe(true);

  await testInfo.attach('mobile-narrow-workspace', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});


test('mobile note header keeps the editable filename inline with its breadcrumb path', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/app');
  const title = page.getByLabel('Назва нотатки');
  await expect(title).toBeVisible();

  const header = page.locator('.document-header').filter({ has: title });
  const layout = await header.evaluate(element => {
    const breadcrumb = element.querySelector('.breadcrumb')!;
    const titleInput = element.querySelector('.document-title-input')!;
    const actions = element.querySelector('.document-actions')!;
    const breadcrumbRect = breadcrumb.getBoundingClientRect();
    const titleRect = titleInput.getBoundingClientRect();
    const actionsRect = actions.getBoundingClientRect();
    const headerRect = element.getBoundingClientRect();
    return {
      hasSyntheticRoot: Boolean(element.querySelector('.breadcrumb-root')),
      folderCount: element.querySelectorAll('.breadcrumb-folder').length,
      breadcrumbTop: breadcrumbRect.top,
      titleTop: titleRect.top,
      titleWidth: titleRect.width,
      actionsTop: actionsRect.top,
      titleBottom: titleRect.bottom,
      actionsRight: actionsRect.right,
      headerRight: headerRect.right,
    };
  });

  expect(layout.hasSyntheticRoot).toBe(false);
  expect(layout.folderCount).toBe(0);
  expect(Math.abs(layout.breadcrumbTop - layout.titleTop)).toBeLessThanOrEqual(2);
  expect(layout.titleWidth).toBeGreaterThan(80);
  expect(layout.actionsTop).toBeGreaterThanOrEqual(layout.titleBottom);
  expect(layout.actionsRight).toBeLessThanOrEqual(layout.headerRight + 1);
  await testInfo.attach('mobile-note-header', { body: await page.screenshot(), contentType: 'image/png' });
});


test('mobile attachment icon keeps an explicit accessible name and opens its manager', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/app');
  const title = page.getByLabel('Назва нотатки');
  await expect(title).toBeVisible();

  const mobileNavigationToggle = page.getByRole('button', { name: 'Перемкнути навігацію', exact: true });
  if (await mobileNavigationToggle.isVisible()) await mobileNavigationToggle.click();

  const attachments = page.getByRole('button', { name: 'Вкладені файли', exact: true });
  await expect(attachments).toBeVisible();
  await expect(attachments).toHaveAttribute('aria-label', 'Вкладені файли');
  await attachments.click();
  await expect(page.getByRole('dialog', { name: 'Вкладені файли' })).toBeVisible();
});


test('workspace keeps Files separate from Git and history contexts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Файли' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Git' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Історія' })).toHaveCount(0);
  await expect(page.locator('.workspace-file-tree')).toBeVisible();
  await expect(page.locator('.document-area')).toBeVisible();
});
