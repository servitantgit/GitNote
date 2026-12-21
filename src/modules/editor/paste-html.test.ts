import { describe, expect, it } from 'vitest';
import { markdownFromHtmlPaste, resolvePasteInsertion } from './paste-html';

describe('markdownFromHtmlPaste', () => {
  it('converts Word HTML: heading, bold, table, strips mso noise', () => {
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head>
      <body><p class="MsoNormal"><b>Сума</b> до сплати<o:p></o:p></p>
      <table class="MsoTableGrid"><tr><td><p class="MsoNormal">Назва</p></td><td><p class="MsoNormal">Сума</p></td></tr>
      <tr><td><p class="MsoNormal">Кава</p></td><td><p class="MsoNormal">1000</p></td></tr></table></body></html>`;
    expect(markdownFromHtmlPaste(html)).toBe(
      '**Сума** до сплати\n\n| Назва | Сума |\n| --- | --- |\n| Кава | 1000 |');
  });

  it('converts headings, emphasis, links and nested lists', () => {
    const html = '<h2>План</h2><p>Дивись <em>уважно</em> і <a href="https://example.com/docs">документацію</a>.</p>' +
      '<ul><li>перше<ul><li>вкладене</li></ul></li><li>друге</li></ul><ol><li>крок</li></ol>';
    expect(markdownFromHtmlPaste(html)).toBe(
      '## План\n\nДивись *уважно* і [документацію](https://example.com/docs).\n\n- перше\n  - вкладене\n- друге\n\n1. крок');
  });

  it('converts Word list paragraphs into a list', () => {
    const html = '<p class="MsoListParagraph" style="mso-list:l0 level1">· молоко</p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level1">· хліб</p>';
    expect(markdownFromHtmlPaste(html)).toBe('- молоко\n- хліб');
  });

  it('honours inline bold/italic styles and drops javascript links', () => {
    const html = '<p><span style="font-weight:bold">жирний</span> <span style="font-style:italic">курсив</span> ' +
      '<a href="javascript:alert(1)">клік</a></p>';
    expect(markdownFromHtmlPaste(html)).toBe('**жирний** *курсив* клік');
  });

  it('returns null for plain HTML so normal paste is unchanged', () => {
    expect(markdownFromHtmlPaste('<meta charset="utf-8">просто текст', 'просто текст')).toBeNull();
    expect(markdownFromHtmlPaste('', 'текст')).toBeNull();
    expect(markdownFromHtmlPaste('<p>той самий текст</p>', 'той самий текст')).toBeNull();
  });
});

describe('resolvePasteInsertion', () => {
  it('keeps paste-link priority over rich HTML', () => {
    expect(resolvePasteInsertion({
      selection: 'документація', plainText: 'https://example.com',
      html: '<a href="https://example.com">https://example.com</a>', inCode: false,
    })).toBe('[документація](https://example.com)');
  });

  it('converts rich HTML when there is no selection link', () => {
    expect(resolvePasteInsertion({
      selection: '', plainText: 'Сума 1000', html: '<p><b>Сума</b> 1000</p>', inCode: false,
    })).toBe('**Сума** 1000');
  });

  it('does nothing inside code blocks', () => {
    expect(resolvePasteInsertion({
      selection: 'текст', plainText: 'https://example.com',
      html: '<p><b>жирний</b></p>', inCode: true,
    })).toBeNull();
  });

  it('leaves plain text paste to the browser', () => {
    expect(resolvePasteInsertion({
      selection: '', plainText: 'звичайний текст', html: '', inCode: false,
    })).toBeNull();
  });
});
