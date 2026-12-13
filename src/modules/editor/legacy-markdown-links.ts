import { markdownLanguage } from '@codemirror/lang-markdown';
import { resolveWorkspaceAssetPath } from '../../core/domain/workspace-file-system';
import { buildWorkspaceMarkdownLink, type WorkspaceLinkTarget } from './wiki-links';

const WIKI_LINK_RE = /\[\[([^\]]+)\]\]/g;
const MARKDOWN_NOTE_RE = /\.(?:md|markdown|mdown)$/i;
type CodeRange = { from: number; to: number };

function findCodeRanges(content: string): CodeRange[] {
  const ranges: CodeRange[] = [];
  markdownLanguage.parser.parse(content).iterate({
    enter(node) {
      if (node.name === 'FencedCode' || node.name === 'InlineCode' || node.name === 'CodeText') {
        ranges.push({ from: node.from, to: node.to });
      }
    },
  });
  return ranges;
}

function isInsideCode(ranges: readonly CodeRange[], position: number): boolean {
  return ranges.some(range => position >= range.from && position < range.to);
}

function parseWikiLink(value: string): { target: string; alias: string } {
  const separator = value.indexOf('|');
  return separator < 0
    ? { target: value.trim(), alias: '' }
    : { target: value.slice(0, separator).trim(), alias: value.slice(separator + 1).trim() };
}

function stripDecorations(value: string): string {
  const suffix = value.search(/[?#]/u);
  return (suffix < 0 ? value : value.slice(0, suffix)).trim();
}

function decodePath(value: string): string | null {
  try {
    return decodeURIComponent(value).replace(/\\/g, '/');
  } catch {
    return null;
  }
}

function withoutMarkdownExtension(value: string): string {
  return value.replace(/\.md$/i, '');
}

function isMarkdownTarget(path: string): boolean {
  return MARKDOWN_NOTE_RE.test(path);
}

/**
 * Convert an MD-Editor wiki target to the same repository-relative convention
 * used by its backlinks index. Relative ./ and ../ targets use the source
 * note's directory; other paths are repository-root-relative; bare names stay
 * bare so the fuzzy basename matcher can resolve them.
 */
export function normalizeLegacyWikiLinkTarget(value: string, sourcePath: string): string | null {
  const { target: rawTarget } = parseWikiLink(value);
  const target = stripDecorations(rawTarget).replace(/\\/g, '/');
  if (!target || target.startsWith('//') || target.startsWith('?') || target.startsWith('#')
    || /^[a-z][a-z\d+.-]*:/i.test(target)) return null;

  if (/^\.{1,2}\//.test(target) || target.startsWith('/')) {
    try {
      return resolveWorkspaceAssetPath(sourcePath, target);
    } catch {
      return null;
    }
  }

  const decoded = decodePath(target);
  if (!decoded || decoded.includes('\0')) return null;
  return decoded.includes('/') ? decoded.replace(/^\/+/, '') : decoded;
}

/** MD-Editor-compatible fuzzy comparison: exact path, extensionless path, then basename. */
export function legacyWikiLinkMatchesPath(linkTarget: string, currentPath: string): boolean {
  const target = String(linkTarget || '').replace(/\\/g, '/');
  const path = String(currentPath || '').replace(/\\/g, '/');
  if (!target || !path) return false;
  if (target === path) return true;

  const targetNoExt = withoutMarkdownExtension(target);
  const pathNoExt = withoutMarkdownExtension(path);
  if (targetNoExt === pathNoExt || target === pathNoExt || targetNoExt === path) return true;

  const basename = path.split('/').pop() || '';
  const basenameNoExt = withoutMarkdownExtension(basename);
  if (target === basename || target === basenameNoExt || targetNoExt === basenameNoExt) return true;

  return targetNoExt.toLocaleLowerCase() === basenameNoExt.toLocaleLowerCase()
    || targetNoExt.toLocaleLowerCase() === pathNoExt.toLocaleLowerCase();
}

/** Resolve a legacy wiki link to a Markdown path in the current repository tree. */
export function resolveLegacyWikiLinkTarget(
  value: string,
  sourcePath: string,
  candidates: readonly WorkspaceLinkTarget[],
): string | null {
  const target = normalizeLegacyWikiLinkTarget(value, sourcePath);
  if (!target) return null;

  const notes = candidates.filter(candidate => isMarkdownTarget(candidate.path));
  const exact = notes.find(candidate => candidate.path === target
    || withoutMarkdownExtension(candidate.path).toLocaleLowerCase() === withoutMarkdownExtension(target).toLocaleLowerCase());
  if (exact) return exact.path;

  const matches = notes.filter(candidate =>
    legacyWikiLinkMatchesPath(target, candidate.path)
    || withoutMarkdownExtension(candidate.title).toLocaleLowerCase() === withoutMarkdownExtension(target).toLocaleLowerCase());
  if (matches.length) {
    const sourceDirectory = sourcePath.split('/').slice(0, -1).join('/');
    return [...matches].sort((a, b) =>
      Number(b.path.split('/').slice(0, -1).join('/') === sourceDirectory)
        - Number(a.path.split('/').slice(0, -1).join('/') === sourceDirectory)
      || a.path.length - b.path.length
      || a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }))[0].path;
  }

  if (target.includes('/')) {
    if (/\.[^/]+$/.test(target) && !isMarkdownTarget(target)) return null;
    return isMarkdownTarget(target) ? target : target + '.md';
  }
  return null;
}

/** Extract raw MD-Editor wiki-link bodies, excluding fenced and inline code. */
export function extractLegacyWikiLinkTargets(content: string): string[] {
  const ranges = findCodeRanges(content);
  const targets = new Set<string>();
  WIKI_LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKI_LINK_RE.exec(content))) {
    if (isInsideCode(ranges, match.index)) continue;
    const target = parseWikiLink(match[1]).target;
    if (target) targets.add(target);
  }
  return [...targets];
}

/** Convert resolvable wiki links to ordinary Markdown links for Preview only. */
export function rewriteLegacyWikiLinksForPreview(
  content: string,
  resolveTarget: (target: string) => string | null,
): string {
  const ranges = findCodeRanges(content);
  WIKI_LINK_RE.lastIndex = 0;
  return content.replace(WIKI_LINK_RE, (match, inner: string, offset: number) => {
    if (isInsideCode(ranges, offset)) return match;
    const { target, alias } = parseWikiLink(inner);
    const path = resolveTarget(inner);
    if (!target || !path) return match;
    const label = alias || stripDecorations(target) || target;
    return buildWorkspaceMarkdownLink(path, label);
  });
}
