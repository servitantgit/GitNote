import { linkFromPaste } from './paste-link';

/**
 * Rich HTML clipboard (Word, web pages) -> Markdown for paste into the editor.
 * Small own converter on DOMParser: headings, emphasis, links, lists,
 * tables (GFM), paragraphs, blockquotes, code. Word mso styles/classes,
 * conditional comments and Office namespaces are stripped.
 * Returns null when there is nothing rich to convert, so plain-text paste
 * stays exactly as the browser would do it.
 */

const RICH_TAGS = /<(h[1-6]|strong|b|em|i|s|del|strike|a|ul|ol|li|table|blockquote|pre|hr|img)\b/i;
const WORD_MARKERS = /mso-|MsoNormal|MsoListParagraph|urn:schemas-microsoft-com|<\/?o:/i;

function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]])/g, '\\$1');
}

function collapse(text: string): string {
  return text.replace(/[\u00a0\s]+/g, ' ');
}

function styleOf(el: Element): string {
  return (el.getAttribute('style') ?? '').toLowerCase();
}

function isBold(el: Element): boolean {
  const style = styleOf(el);
  return /font-weight\s*:\s*(bold|[6-9]00)/.test(style);
}

function isItalic(el: Element): boolean {
  return /font-style\s*:\s*italic/.test(styleOf(el));
}

function wrapInline(inner: string, marker: string): string {
  const trimmed = inner.trim();
  if (!trimmed) return inner;
  const leading = inner.startsWith(' ') ? ' ' : '';
  const trailing = inner.endsWith(' ') ? ' ' : '';
  return `${leading}${marker}${trimmed}${marker}${trailing}`;
}

function inlineChildren(el: Node): string {
  let out = '';
  el.childNodes.forEach(child => { out += inlineNode(child); });
  return out;
}

function inlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeMarkdown(collapse(node.textContent ?? ''));
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (['style', 'script', 'meta', 'link', 'title'].includes(tag) || tag.includes(':')) return '';
  if (tag === 'br') return '\n';
  if (tag === 'img') {
    const src = el.getAttribute('src') ?? '';
    if (!/^https?:\/\//i.test(src)) return '';
    return `![${escapeMarkdown(el.getAttribute('alt') ?? '')}](${src})`;
  }
  let inner = inlineChildren(el);
  if (tag === 'code') {
    const code = (el.textContent ?? '').trim();
    return code ? `\`${code.replace(/`/g, '')}\`` : '';
  }
  if (tag === 'a') {
    const href = (el.getAttribute('href') ?? '').trim();
    const text = inner.trim();
    if (!href || /^(javascript|data|vbscript):/i.test(href)) return inner;
    if (!text || text === href) return href;
    const target = /[()]/.test(href) ? `<${href}>` : href;
    return `[${text}](${target})`;
  }
  if (tag === 'strong' || tag === 'b' || isBold(el)) inner = wrapInline(inner, '**');
  if (tag === 'em' || tag === 'i' || isItalic(el)) inner = wrapInline(inner, '*');
  if (tag === 's' || tag === 'del' || tag === 'strike') inner = wrapInline(inner, '~~');
  return inner;
}

function listItems(list: Element, depth: number): string[] {
  const ordered = list.tagName.toLowerCase() === 'ol';
  const lines: string[] = [];
  let index = 1;
  Array.from(list.children).forEach(child => {
    if (child.tagName.toLowerCase() !== 'li') return;
    const nested = Array.from(child.children).filter(c => ['ul', 'ol'].includes(c.tagName.toLowerCase()));
    const cloneText = Array.from(child.childNodes)
      .filter(n => !(n.nodeType === Node.ELEMENT_NODE && ['ul', 'ol'].includes((n as Element).tagName.toLowerCase())))
      .map(n => inlineNode(n)).join('').trim();
    const marker = ordered ? `${index++}.` : '-';
    lines.push(`${'  '.repeat(depth)}${marker} ${cloneText}`.trimEnd());
    nested.forEach(n => lines.push(...listItems(n, depth + 1)));
  });
  return lines;
}

function tableMarkdown(table: Element): string {
  const rows = Array.from(table.querySelectorAll('tr')).map(row =>
    Array.from(row.querySelectorAll('th, td')).map(cell =>
      inlineChildren(cell).trim().replace(/\|/g, '\\|').replace(/\n+/g, ' ')));
  const usable = rows.filter(r => r.length);
  if (!usable.length) return '';
  const width = Math.max(...usable.map(r => r.length));
  const pad = (r: string[]) => [...r, ...Array(width - r.length).fill('')];
  const [head, ...body] = usable;
  const lines = [
    `| ${pad(head).join(' | ')} |`,
    `| ${Array(width).fill('---').join(' | ')} |`,
    ...body.map(r => `| ${pad(r).join(' | ')} |`),
  ];
  return lines.join('\n');
}

function isWordListParagraph(el: Element): boolean {
  const cls = el.getAttribute('class') ?? '';
  return /MsoListParagraph/i.test(cls) || /mso-list/i.test(styleOf(el));
}

function wordListItemText(el: Element): string {
  return inlineChildren(el).trim().replace(/^(?:[·•\-–—]|\d+[.)])\s+/, '');
}

const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'figure', 'figcaption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'blockquote', 'pre', 'hr']);

function blocksFrom(container: Element): string[] {
  const blocks: string[] = [];
  let pendingList: string[] = [];
  const flushList = () => {
    if (pendingList.length) blocks.push(pendingList.join('\n'));
    pendingList = [];
  };
  const push = (text: string) => {
    const trimmed = text.trim();
    if (trimmed) blocks.push(trimmed);
  };

  Array.from(container.childNodes).forEach(node => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = escapeMarkdown(collapse(node.textContent ?? '')).trim();
      if (text) { flushList(); push(text); }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (['style', 'script', 'meta', 'link', 'title'].includes(tag) || tag.includes(':')) return;

    if (isWordListParagraph(el)) {
      pendingList.push(`- ${wordListItemText(el)}`);
      return;
    }
    flushList();

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      push(`${'#'.repeat(level)} ${inlineChildren(el).trim()}`);
    } else if (tag === 'ul' || tag === 'ol') {
      push(listItems(el, 0).join('\n'));
    } else if (tag === 'table') {
      push(tableMarkdown(el));
    } else if (tag === 'blockquote') {
      const inner = blocksFrom(el).join('\n\n') || inlineChildren(el).trim();
      push(inner.split('\n').map(line => `> ${line}`).join('\n'));
    } else if (tag === 'pre') {
      push('```\n' + (el.textContent ?? '').replace(/\n$/, '') + '\n```');
    } else if (tag === 'hr') {
      push('---');
    } else if (BLOCK_TAGS.has(tag)) {
      const hasBlockChild = Array.from(el.children).some(c => BLOCK_TAGS.has(c.tagName.toLowerCase()));
      if (hasBlockChild) blocks.push(...blocksFrom(el));
      else push(inlineChildren(el));
    } else {
      push(inlineNode(el));
    }
  });
  flushList();
  return blocks;
}

export function markdownFromHtmlPaste(html: string, plainText = ''): string | null {
  if (!html.trim()) return null;
  if (!RICH_TAGS.test(html) && !WORD_MARKERS.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style, script, meta, link, title').forEach(el => el.remove());
  const markdown = blocksFrom(doc.body).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!markdown) return null;
  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
  if (plainText && normalize(markdown) === normalize(plainText)) return null;
  return markdown;
}

/**
 * What a paste should insert, or null for the browser's normal paste.
 * Order preserves existing behavior: image files are handled by the caller,
 * a URL over a selection becomes a link, rich HTML becomes Markdown.
 * Inside code, everything stays a normal plain paste.
 */
export function resolvePasteInsertion(input: {
  selection: string;
  plainText: string;
  html: string;
  inCode: boolean;
}): string | null {
  if (input.inCode) return null;
  const link = linkFromPaste(input.selection, input.plainText, false);
  if (link) return link;
  return markdownFromHtmlPaste(input.html, input.plainText);
}
