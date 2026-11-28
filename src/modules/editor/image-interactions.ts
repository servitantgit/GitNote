import { markdownLanguage } from '@codemirror/lang-markdown';

export interface MarkdownImageRange {
  from: number;
  to: number;
  titleFrom?: number;
  titleTo?: number;
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

const WIDTH_MARKER = /\s*\[gitnote-width:(\d{1,4})\]$/i;

export function parseGitNoteImageTitle(title: string | null | undefined): { title: string | null; width: number | null } {
  if (!title) return { title: title ?? null, width: null };
  const match = WIDTH_MARKER.exec(title);
  if (!match) return { title, width: null };
  const width = Number(match[1]);
  if (!Number.isInteger(width) || width < 20 || width > 4096) return { title, width: null };
  const visibleTitle = title.slice(0, match.index).trimEnd();
  return { title: visibleTitle || null, width };
}

export function findMarkdownImageRanges(content: string): MarkdownImageRange[] {
  const tree = markdownLanguage.parser.parse(content);
  const ranges: MarkdownImageRange[] = [];
  tree.iterate({
    enter(node) {
      if (node.name !== 'Image') return;
      const title = node.node.getChild('LinkTitle');
      ranges.push({
        from: node.from,
        to: node.to,
        ...(title ? { titleFrom: title.from, titleTo: title.to } : {}),
      });
    },
  });
  return ranges;
}

function escapeMarkdownTitle(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\\"').replace(/[\r\n]+/g, ' ');
}

export function createImageWidthChange(content: string, imageIndex: number, width: number | null): TextChange | null {
  const range = findMarkdownImageRanges(content)[imageIndex];
  if (!range) return null;
  const normalizedWidth = width === null ? null : Math.max(20, Math.min(4096, Math.round(width)));
  if (range.titleFrom !== undefined && range.titleTo !== undefined) {
    const rawTitle = content.slice(range.titleFrom, range.titleTo);
    const innerTitle = rawTitle.length >= 2 ? rawTitle.slice(1, -1) : rawTitle;
    const parsed = parseGitNoteImageTitle(innerTitle);
    const baseTitle = parsed.title ?? '';
    const nextTitle = normalizedWidth === null
      ? baseTitle
      : (baseTitle ? baseTitle + ' ' : '') + '[gitnote-width:' + normalizedWidth + ']';
    if (normalizedWidth === null && !baseTitle) {
      let from = range.titleFrom;
      while (from > range.from && /\\s/.test(content[from - 1])) from -= 1;
      return { from, to: range.titleTo, insert: '' };
    }
    const insert = nextTitle ? '"' + escapeMarkdownTitle(nextTitle) + '"' : '';
    if (insert === rawTitle) return null;
    return { from: range.titleFrom, to: range.titleTo, insert };
  }
  if (normalizedWidth === null) return null;
  const position = range.to - 1;
  return { from: position, to: position, insert: ' "[gitnote-width:' + normalizedWidth + ']"' };
}
