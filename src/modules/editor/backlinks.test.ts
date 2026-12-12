import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from '../../core/domain/document-source';
import { findBacklinks } from './backlinks';

function note(id: string, title: string, path: string, content: string, repositoryId = 'local'): DocumentRecord {
  return { id, title, path, content, repositoryId, syncState: 'local', createdAt: 1, updatedAt: 1 };
}

describe('findBacklinks', () => {
  it('finds local Markdown links and returns each source note once', () => {
    const target = note('target', 'Target', 'Notes/Target.md', '');
    const source = note('source', 'Source', 'Notes/Source.md',
      '[First](Target.md#intro) and [again](./Target.md?view=full)');
    expect(findBacklinks([target, source], target)).toEqual([
      { id: 'source', title: 'Source', path: 'Notes/Source.md' },
    ]);
  });

  it('resolves encoded and workspace-root-relative paths', () => {
    const target = note('target', 'Target', 'Notes/Target file.md', '');
    const source = note('source', 'Source', 'Archive/Source.md',
      '[Target](/Notes/Target%20file.md#section)');
    expect(findBacklinks([target, source], target)).toHaveLength(1);
  });

  it('ignores external URLs, attachments, images, code examples, self-links and other repositories', () => {
    const target = note('target', 'Target', 'Notes/Target.md', '');
    const source = note('source', 'Source', 'Notes/Source.md', [
      '[External](https://example.com/Notes/Target.md)',
      '[Attachment](attachment:owned-file)',
      '![Image](Target.md)',
      '```md',
      '[Code](Target.md)',
      '```',
      '[Self](Source.md)',
    ].join('\n'));
    const other = note('other', 'Other repository', 'Notes/Other.md', '[Target](Target.md)', 'another');
    expect(findBacklinks([target, source, other], target)).toEqual([]);
  });

  it('does not resolve paths that escape the workspace root', () => {
    const target = note('target', 'Target', 'Target.md', '');
    const source = note('source', 'Source', 'Notes/Source.md', '[Outside](../../Target.md)');
    expect(findBacklinks([target, source], target)).toEqual([]);
  });
});
