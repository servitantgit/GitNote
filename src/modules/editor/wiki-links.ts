import { syntaxTree } from '@codemirror/language';
import type { CompletionContext, CompletionSource } from '@codemirror/autocomplete';

export interface WorkspaceLinkTarget {
  path: string;
  title: string;
}

/** Rank local workspace files by title, then by path, without changing their VFS paths. */
export function rankWorkspaceLinkTargets(
  targets: readonly WorkspaceLinkTarget[],
  query: string,
  limit = 8,
): WorkspaceLinkTarget[] {
  const search = query.trim().toLocaleLowerCase();
  const unique = new Map<string, { path: string; title: string; group: number }>();

  for (const target of targets) {
    if (!target.path || unique.has(target.path)) continue;
    const title = target.title.trim() || target.path.split('/').pop() || target.path;
    const titleKey = title.toLocaleLowerCase();
    const pathKey = target.path.toLocaleLowerCase();
    const group = !search || titleKey.startsWith(search) ? 0
      : titleKey.includes(search) ? 1
        : pathKey.includes(search) ? 2 : -1;
    if (group < 0) continue;
    unique.set(target.path, { path: target.path, title, group });
  }

  return [...unique.values()]
    .sort((a, b) => a.group - b.group
      || Number(!/\.md$/i.test(a.path)) - Number(!/\.md$/i.test(b.path))
      || a.path.length - b.path.length
      || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
      || a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }))
    .slice(0, Math.max(0, limit))
    .map(({ path, title }) => ({ path, title }));
}

function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, character =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase());
}

/** Build a root-relative Markdown link that remains unambiguous for special path characters. */
export function buildWorkspaceMarkdownLink(path: string, title: string): string {
  const label = (title.trim() || path.split('/').pop() || path)
    .replaceAll('\\', '\\\\')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
    .replace(/[\r\n]+/g, ' ');
  const destination = '/' + path.split('/').filter(Boolean).map(encodePathSegment).join('/');
  return '[' + label + '](' + destination + ')';
}

function cursorIsInCode(context: CompletionContext): boolean {
  for (let node = syntaxTree(context.state).resolveInner(context.pos, -1); node;) {
    if (node.name === 'FencedCode' || node.name === 'InlineCode' || node.name === 'CodeText') return true;
    const parent = node.parent;
    if (!parent) break;
    node = parent;
  }
  return false;
}

/** CodeMirror 6 completion source for the [[ trigger; accepted items become ordinary Markdown links. */
export function createWorkspaceLinkCompletionSource(
  getTargets: () => readonly WorkspaceLinkTarget[],
): CompletionSource {
  return context => {
    const match = context.matchBefore(/\[\[[^\[\]]*$/);
    if (!match || cursorIsInCode(context)) return null;

    const targets = rankWorkspaceLinkTargets(getTargets(), match.text.slice(2));
    if (targets.length === 0) return null;

    return {
      from: match.from,
      filter: false,
      options: targets.map(target => ({
        label: target.title,
        detail: target.path,
        type: 'file',
        apply: buildWorkspaceMarkdownLink(target.path, target.title),
      })),
    };
  };
}
