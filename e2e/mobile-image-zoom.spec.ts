import { expect, test } from '@playwright/test';

async function createNoteFromMenu(page: import('@playwright/test').Page) {
  const tabs = page.locator('.document-tabs [role="tab"]');
  const previousTabCount = await tabs.count();
  const trigger = page.locator('.create-menu > button[aria-label="Створити"]');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  await expect(tabs).toHaveCount(previousTabCount + 1);
}

test('keeps Markdown images rendered during mobile page zoom, pan and reset in Live and Preview', async ({ page }, testInfo) => {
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
  await expect(page.locator('.save-indicator')).toHaveText('Збережено локально');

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
    await testInfo.attach(mode.toLowerCase() + '-pinched', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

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
    expect(beforePan.previewScrollHeight).toBeGreaterThan(beforePan.previewClientHeight);
    // In Live mode the image begins below the initial zoomed visual viewport.
    // Start on the non-scrollable editor language label and pan the page viewport
    // down until the image enters view, as a user would with a one-finger swipe.
    const panSurface = page.locator('.editor-language');
    await expect(panSurface).toBeVisible();
    const panSurfaceBounds = await panSurface.boundingBox();
    if (!panSurfaceBounds) throw new Error(mode + ' editor toolbar has no bounds during pan.');
    const gesturePoint = await page.evaluate(bounds => {
      const viewport = window.visualViewport;
      if (!viewport) throw new Error('Visual viewport is unavailable during pan.');
      const left = Math.max(bounds.x, viewport.offsetLeft);
      const top = Math.max(bounds.y, viewport.offsetTop);
      const right = Math.min(bounds.x + bounds.width, viewport.offsetLeft + viewport.width);
      const bottom = Math.min(bounds.y + bounds.height, viewport.offsetTop + viewport.height);
      if (right <= left || bottom <= top) {
        throw new Error('Editor toolbar does not intersect the visible visual viewport during pan.');
      }
      const x = (left + right) / 2 - viewport.offsetLeft;
      const y = (top + bottom) / 2 - viewport.offsetTop;
      if (x < 0 || y <= 240 || x >= viewport.width || y >= viewport.height) {
        throw new Error('Toolbar target does not leave room for an upward viewport pan.');
      }
      return { x, y };
    }, panSurfaceBounds);

    await cdp.send('Input.synthesizeScrollGesture', {
      ...gesturePoint,
      xDistance: 0,
      yDistance: 240,
      speed: 800,
      gestureSourceType: 'touch',
    });
    await expect.poll(async () => (await readPanState()).visualTop)
      .not.toBe(beforePan.visualTop);

    const afterPan = await image.evaluate(element => {
      const imageElement = element as HTMLImageElement;
      const rect = imageElement.getBoundingClientRect();
      return {
        connected: imageElement.isConnected,
        naturalWidth: imageElement.naturalWidth,
        width: rect.width,
        height: rect.height,
        visibleInVisualViewport: Boolean(window.visualViewport
          && rect.right > window.visualViewport.offsetLeft
          && rect.left < window.visualViewport.offsetLeft + window.visualViewport.width
          && rect.bottom > window.visualViewport.offsetTop
          && rect.top < window.visualViewport.offsetTop + window.visualViewport.height),
      };
    });
    expect(afterPan.connected).toBe(true);
    expect(afterPan.naturalWidth).toBe(1200);
    expect(afterPan.width).toBeGreaterThan(0);
    expect(afterPan.height).toBeGreaterThan(0);
    expect(afterPan.visibleInVisualViewport).toBe(true);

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
