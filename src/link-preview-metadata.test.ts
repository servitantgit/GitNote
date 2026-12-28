import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';

const TITLE = 'GitNotes — нотатки й документи у вашому GitHub';
const DESCRIPTION = 'GitNotes — вебзастосунок для нотаток і документів, який використовує ваш GitHub-репозиторій як сховище та історію версій. Локальний простір доступний додатково у браузері.';
const CANONICAL_URL = 'https://gitnotes.pages.dev/';
const IMAGE_URL = 'https://gitnotes.pages.dev/og-image.png';

function parsedIndex() {
  return new DOMParser().parseFromString(indexHtml, 'text/html');
}

function metaContents(document: Document, selector: string) {
  return [...document.querySelectorAll<HTMLMetaElement>(selector)]
    .map((element) => element.content);
}

describe('link preview metadata', () => {
  it('describes GitNotes honestly for Telegram and other link previews', () => {
    const document = parsedIndex();

    expect(document.title).toBe(TITLE);
    expect(metaContents(document, 'meta[name="description"]')).toEqual([DESCRIPTION]);
    expect(metaContents(document, 'meta[property="og:type"]')).toEqual(['website']);
    expect(metaContents(document, 'meta[property="og:site_name"]')).toEqual(['GitNotes']);
    expect(metaContents(document, 'meta[property="og:locale"]')).toEqual(['uk_UA']);
    expect(metaContents(document, 'meta[property="og:title"]')).toEqual([TITLE]);
    expect(metaContents(document, 'meta[property="og:description"]')).toEqual([DESCRIPTION]);
    expect(metaContents(document, 'meta[property="og:url"]')).toEqual([CANONICAL_URL]);
    expect(metaContents(document, 'meta[name="twitter:card"]')).toEqual(['summary_large_image']);
    expect(metaContents(document, 'meta[name="twitter:title"]')).toEqual([TITLE]);
    expect(metaContents(document, 'meta[name="twitter:description"]')).toEqual([DESCRIPTION]);
    expect(DESCRIPTION).not.toContain('підготовкою до GitHub');
  });

  it('uses one canonical URL and one absolute 1200x630 preview image', () => {
    const document = parsedIndex();
    const canonical = [...document.querySelectorAll<HTMLLinkElement>('link[rel="canonical"]')]
      .map((element) => element.href);

    expect(canonical).toEqual([CANONICAL_URL]);
    expect(metaContents(document, 'meta[property="og:image"]')).toEqual([IMAGE_URL]);
    expect(metaContents(document, 'meta[property="og:image:secure_url"]')).toEqual([IMAGE_URL]);
    expect(metaContents(document, 'meta[property="og:image:type"]')).toEqual(['image/png']);
    expect(metaContents(document, 'meta[property="og:image:width"]')).toEqual(['1200']);
    expect(metaContents(document, 'meta[property="og:image:height"]')).toEqual(['630']);
    expect(metaContents(document, 'meta[property="og:image:alt"]')).toEqual([
      'Логотип GitNotes: нотатник із гілкою Git',
    ]);
    expect(metaContents(document, 'meta[name="twitter:image"]')).toEqual([IMAGE_URL]);
    expect(metaContents(document, 'meta[name="twitter:image:alt"]')).toEqual([
      'Логотип GitNotes: нотатник із гілкою Git',
    ]);
  });
});
