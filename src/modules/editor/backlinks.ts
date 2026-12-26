import { markdownLanguage } from '@codemirror/lang-markdown';
import type { DocumentRecord } from '../../core/domain/document-source';
import { resolveWorkspaceAssetPath } from '../../core/domain/workspace-file-system';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';
import {
  extractLegacyWikiLinkTargets,
  legacyWikiLinkMatchesPath,
  normalizeLegacyWikiLinkTarget,
} from './legacy-markdown-links';

export interface BacklinkItem {
  id: string;
  title: string;
  path: string;
}

interface LocalMarkdownReferences {
  markdown: ReadonlySet<string>;
  wiki: ReadonlySet<string>;
}

const parsedTargets = new WeakMap<DocumentRecord, LocalMarkdownReferences>();

function getLocalMarkdownTargets(note: DocumentRecord): LocalMarkdownReferences {
  const cached = parsedTargets.get(note);
  if (cached) return cached;
  const markdown = new Set<string>();
  const wiki = new Set<string>();
  if (note.path) {
    const tree = markdownLanguage.parser.parse(note.content);
    tree.iterate({
      enter(node) {
        if (node.name !== 'Link') return;
        const destination = node.node.getChild('URL');
        if (!destination) return;
        const target = resolveWorkspaceAssetPath(note.path!, note.content.slice(destination.from, destination.to));
        if (target) markdown.add(target);
      },
    });
    for (const rawTarget of extractLegacyWikiLinkTargets(note.content)) {
      const target = normalizeLegacyWikiLinkTarget(rawTarget, note.path);
      if (target) wiki.add(target);
    }
  }
  const references = { markdown, wiki };
  parsedTargets.set(note, references);
  return references;
}

/** Find other Markdown notes in the same repository that link to the target note. */
export function findBacklinks(
  notes: readonly DocumentRecord[],
  targetNote: Pick<DocumentRecord, 'id' | 'repositoryId' | 'path'>,
): BacklinkItem[] {
  if (!targetNote.path) return [];
  return notes
    .filter(note => {
      if (note.id === targetNote.id || note.repositoryId !== targetNote.repositoryId || !note.path) return false;
      const references = getLocalMarkdownTargets(note);
      return references.markdown.has(targetNote.path!)
        || [...references.wiki].some(target => legacyWikiLinkMatchesPath(target, targetNote.path!));
    })
    .map(note => ({ id: note.id, title: noteTitleFromPath(note.path, note.title || 'Без назви'), path: note.path! }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}
