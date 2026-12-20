import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


async function createNoteFromMenu(page: import('@playwright/test').Page) {
  const tabs = page.locator('.document-tabs [role="tab"]');
  const previousTabCount = await tabs.count();
  const trigger = page.locator('.create-menu > button[aria-label="Створити"]');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const createDialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await createDialog.getByLabel('Назва файлу').fill('Без назви');
  await createDialog.getByRole('button', { name: 'Створити' }).click();
  await expect(tabs).toHaveCount(previousTabCount + 1);
}

test('keeps Markdown images rendered during mobile page zoom in Live and Preview and pans Preview', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
    screenWidth: 390,
    screenHeight: 844,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">',
    '<rect width="1200" height="900" fill="#dbeafe"/>',
    '<circle cx="600" cy="450" r="280" fill="#2563eb"/>',
    '<circle cx="600" cy="450" r="150" fill="#fbbf24"/>',
    '</svg>',
  ].join('');
  await page.route('https://images.test/large.svg', route => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: svg,
  }));

  await page.goto('/app');
  await expect(page).toHaveURL(/\/app$/);
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(390);
  await expect(page.evaluate(() => window.innerHeight)).resolves.toBe(844);
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();
  await createNoteFromMenu(page);
  // Close the drawer through its top-bar control; the backdrop is underneath the drawer itself.
  await page.getByRole('button', { name: 'Перемкнути навігацію' }).click();
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await page.getByLabel('Назва нотатки').fill('Mobile image zoom');
  const content = [
    '# Mobile image zoom',
    '',
    '![Pinch target](https://images.test/large.svg)',
    '',
    ...Array.from({ length: 14 }, (_, index) =>
      'Paragraph ' + (index + 1) + ': content below the image keeps the mobile preview scrollable while the viewport is zoomed.'),
  ].join('\n');
  await page.locator('.cm-content').fill(content);
  await expect.poll(async () => page.evaluate(async expected => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const note = (await database.notes.toArray()).find(item => item.title === 'Mobile image zoom');
    return note?.content.replace(/\s+/g, ' ').trim() === expected.replace(/\s+/g, ' ').trim();
  }, content)).toBe(true);
  await expect(page.locator('.save-indicator')).toHaveCount(0);
  await expect(page.getByText('Збережено локально', { exact: true })).toHaveCount(0);

  const readPanState = () => page.evaluate(() => {
    const preview = document.querySelector<HTMLElement>('.markdown-preview');
    return {
      visualLeft: window.visualViewport?.offsetLeft ?? 0,
      visualTop: window.visualViewport?.offsetTop ?? 0,
      visualScale: window.visualViewport?.scale ?? 1,
      visualWidth: window.visualViewport?.width ?? window.innerWidth,
      visualHeight: window.visualViewport?.height ?? window.innerHeight,
      layoutWidth: window.innerWidth,
      layoutHeight: window.innerHeight,
      pageLeft: window.visualViewport?.pageLeft ?? window.scrollX,
      pageTop: window.visualViewport?.pageTop ?? window.scrollY,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      previewScrollTop: preview?.scrollTop ?? 0,
      previewScrollHeight: preview?.scrollHeight ?? 0,
      previewClientHeight: preview?.clientHeight ?? 0,
    };
  });

  for (const mode of ['Preview', 'Live'] as const) {
    await page.getByRole('tab', { name: mode, exact: true }).click();
    const preview = page.locator('.markdown-preview');
    await expect(preview).toBeVisible();
    const image = preview.getByRole('img', { name: 'Pinch target' });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(1200);
    await image.scrollIntoViewIfNeeded();

    const imageBounds = await image.boundingBox();
    if (!imageBounds) throw new Error(mode + ' image has no visible bounds before pinch.');
    const startScale = await page.evaluate(() => window.visualViewport?.scale ?? 1);
    expect(startScale).toBeCloseTo(1, 1);

    // Headless Chromium does not reliably synthesize mobile pinch input. Set the
    // resulting browser page scale directly, then verify the rendered document at that scale.
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1)).toBeGreaterThan(1.2);
    const afterPinch = await image.evaluate(element => {
      const imageElement = element as HTMLImageElement;
      const rect = imageElement.getBoundingClientRect();
      const style = getComputedStyle(imageElement);
      return {
        connected: imageElement.isConnected,
        complete: imageElement.complete,
        naturalWidth: imageElement.naturalWidth,
        width: rect.width,
        height: rect.height,
        display: style.display,
        visibility: style.visibility,
        opacity: style.opacity,
      };
    });
    expect(afterPinch.connected).toBe(true);
    expect(afterPinch.complete).toBe(true);
    expect(afterPinch.naturalWidth).toBe(1200);
    expect(afterPinch.width).toBeGreaterThan(0);
    expect(afterPinch.height).toBeGreaterThan(0);
    expect(afterPinch.display).not.toBe('none');
    expect(afterPinch.visibility).not.toBe('hidden');
    expect(Number(afterPinch.opacity)).toBeGreaterThan(0);

    const beforePan = await readPanState();
    expect(beforePan.visualScale).toBeGreaterThan(1.2);
    expect(beforePan.visualWidth).toBeLessThan(beforePan.layoutWidth);
    expect(beforePan.visualHeight).toBeLessThan(beforePan.layoutHeight);

    if (mode === 'Preview') {
      expect(beforePan.previewScrollHeight).toBeGreaterThan(beforePan.previewClientHeight);
      const previewBounds = await preview.boundingBox();
      if (!previewBounds) throw new Error('Preview has no bounds during pan.');
      // In Preview mode the visible part of the scroll surface remains within
      // the zoomed visual viewport. Live stacks Preview below Source on mobile,
      // so its content is outside this top-anchored zoom viewport.
      const gesturePoint = await page.evaluate(bounds => {
        const viewport = window.visualViewport;
        if (!viewport) throw new Error('Visual viewport is unavailable during pan.');
        const left = Math.max(bounds.x, viewport.offsetLeft);
        const top = Math.max(bounds.y, viewport.offsetTop);
        const right = Math.min(bounds.x + bounds.width, viewport.offsetLeft + viewport.width);
        const bottom = Math.min(bounds.y + bounds.height, viewport.offsetTop + viewport.height);
        if (right <= left || bottom <= top) {
          throw new Error('Preview does not intersect the visible visual viewport during pan.');
        }
        const x = (left + right) / 2 - viewport.offsetLeft;
        const y = (top + bottom) / 2 - viewport.offsetTop;
        if (x < 0 || y <= 120 || x >= viewport.width || y >= viewport.height) {
          throw new Error('Visible Preview target does not leave room for an upward touch swipe.');
        }
        return { x, y };
      }, previewBounds);

      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...gesturePoint, id: 1, force: 1 }],
      });
      for (const delta of [30, 60, 90, 120]) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ ...gesturePoint, y: gesturePoint.y - delta, id: 1, force: 1 }],
        });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await expect.poll(() => preview.evaluate(element => element.scrollTop))
        .not.toBe(beforePan.previewScrollTop);
    }

    const afterPan = await image.evaluate(element => {
      const imageElement = element as HTMLImageElement;
      const rect = imageElement.getBoundingClientRect();
      return {
        connected: imageElement.isConnected,
        naturalWidth: imageElement.naturalWidth,
        width: rect.width,
        height: rect.height,
      };
    });
    expect(afterPan.connected).toBe(true);
    expect(afterPan.naturalWidth).toBe(1200);
    expect(afterPan.width).toBeGreaterThan(0);
    expect(afterPan.height).toBeGreaterThan(0);

    const resetBounds = await preview.boundingBox();
    if (!resetBounds) throw new Error(mode + ' preview has no bounds before zoom reset.');
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1)).toBeGreaterThan(0.9);
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale ?? 1)).toBeLessThan(1.1);

    await image.scrollIntoViewIfNeeded();
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(1200);
    await testInfo.attach(mode.toLowerCase() + '-reset', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  }

  const storedContent = await page.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    return (await database.notes.toArray()).find(note => note.title === 'Mobile image zoom')?.content ?? null;
  });
  expect(storedContent).toBe(content);
  await cdp.detach();
});
