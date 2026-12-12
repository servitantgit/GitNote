import { markdownLanguage } from '@codemirror/lang-markdown';
import type { DocumentRecord } from '../../core/domain/document-source';
import { resolveWorkspaceAssetPath } from '../../core/domain/workspace-file-system';

export interface BacklinkItem {
  id: string;
  title: string;
  path: string;
}

const parsedTargets = new WeakMap<DocumentRecord, ReadonlySet<string>>();

function getLocalMarkdownTargets(note: DocumentRecord): ReadonlySet<string> {
  const cached = parsedTargets.get(note);
  if (cached) return cached;
  const targets = new Set<string>();
  if (note.path) {
    const tree = markdownLanguage.parser.parse(note.content);
    tree.iterate({
      enter(node) {
        if (node.name !== 'Link') return;
        const destination = node.node.getChild('URL');
        if (!destination) return;
        const target = resolveWorkspaceAssetPath(note.path!, note.content.slice(destination.from, destination.to));
        if (target) targets.add(target);
      },
    });
  }
  parsedTargets.set(note, targets);
  return targets;
}

/** Find other Markdown notes in the same repository that link to the target note. */
export function findBacklinks(
  notes: readonly DocumentRecord[],
  targetNote: Pick<DocumentRecord, 'id' | 'repositoryId' | 'path'>,
): BacklinkItem[] {
  if (!targetNote.path) return [];
  return notes
    .filter(note => note.id !== targetNote.id
      && note.repositoryId === targetNote.repositoryId
      && getLocalMarkdownTargets(note).has(targetNote.path!))
    .map(note => ({ id: note.id, title: note.title || 'Без назви', path: note.path! }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}
