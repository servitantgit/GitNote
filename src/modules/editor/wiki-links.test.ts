import { describe, expect, it } from 'vitest';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import {
  buildWorkspaceMarkdownLink,
  createWorkspaceLinkCompletionSource,
  rankWorkspaceLinkTargets,
  type WorkspaceLinkTarget,
} from './wiki-links';

const targets: WorkspaceLinkTarget[] = [
  { path: 'Notes/long-folder/Planning.md', title: 'Planning' },
  { path: 'Notes/Ideas.md', title: 'Ideas' },
  { path: 'Documents/Planning.xlsx', title: 'Planning.xlsx' },
  { path: 'Archive/old-planning.md', title: 'Old planning' },
];

describe('workspace link suggestions', () => {
  it('ranks title prefix, title contains and path matches in that order', () => {
    expect(rankWorkspaceLinkTargets(targets, 'plan').map(item => item.path)).toEqual([
      'Notes/long-folder/Planning.md',
      'Documents/Planning.xlsx',
      'Archive/old-planning.md',
    ]);
  });

  it('prioritizes Markdown and shorter paths for an empty query and applies a limit', () => {
    expect(rankWorkspaceLinkTargets([
      { path: 'Deep/Folder/note.md', title: 'Deep note' },
      { path: 'note.md', title: 'Note' },
      { path: 'image.png', title: 'Image' },
    ], '', 2).map(item => item.path)).toEqual(['note.md', 'Deep/Folder/note.md']);
  });

  it('uses the note title rather than its generated VFS filename', () => {
    expect(rankWorkspaceLinkTargets([
      { path: 'Notes/0a1b2c.md', title: 'Meeting notes' },
    ], 'meeting')).toEqual([{ path: 'Notes/0a1b2c.md', title: 'Meeting notes' }]);
  });

  it('builds a root-relative link and encodes special path characters once', () => {
    expect(buildWorkspaceMarkdownLink('Notes/100% done (draft).md', 'Review [draft]'))
      .toBe('[Review \\[draft\\]](/Notes/100%25%20done%20%28draft%29.md)');
  });

  it('replaces the [[query prefix with the selected Markdown link', async () => {
    const state = EditorState.create({ doc: 'See [[plan', extensions: [markdown()] });
    const context = new CompletionContext(state, state.doc.length, true);
    const result = await createWorkspaceLinkCompletionSource(() => targets)(context);
    expect(result?.from).toBe(4);
    expect(result?.options[0]).toMatchObject({
      label: 'Planning',
      detail: 'Notes/long-folder/Planning.md',
      apply: '[Planning](/Notes/long-folder/Planning.md)',
    });
  });

  it('does not offer completion inside fenced or inline code', async () => {
    const source = createWorkspaceLinkCompletionSource(() => targets);
    const fence = String.fromCharCode(96).repeat(3);
    const fenced = fence + 'md\n[[plan';
    const fencedState = EditorState.create({ doc: fenced, extensions: [markdown()] });
    expect(await source(new CompletionContext(fencedState, fencedState.doc.length, true))).toBeNull();

    const marker = String.fromCharCode(96);
    const inline = 'Example ' + marker + '[[plan' + marker;
    const inlineState = EditorState.create({ doc: inline, extensions: [markdown()] });
    expect(await source(new CompletionContext(inlineState, inlineState.doc.length - 1, true))).toBeNull();
  });

  it('does not offer a menu for a closed marker or when there are no matching files', async () => {
    const source = createWorkspaceLinkCompletionSource(() => targets);
    const closed = EditorState.create({ doc: '[[plan]]', extensions: [markdown()] });
    expect(await source(new CompletionContext(closed, closed.doc.length, true))).toBeNull();
    const noMatch = EditorState.create({ doc: '[[missing', extensions: [markdown()] });
    expect(await source(new CompletionContext(noMatch, noMatch.doc.length, true))).toBeNull();
  });
});
