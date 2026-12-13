import { describe, expect, it } from 'vitest';
import { normalizeExternalImageUrl, renderMarkdown } from './markdown-preview';

describe('MD-Editor legacy wiki links in Preview', () => {
  it('renders aliases as internal Markdown links without changing source or code examples', async () => {
    const fence = String.fromCharCode(96).repeat(3);
    const marker = String.fromCharCode(96);
    const source = [
      '[[Notes/Target file.md|Open target]] and [[Missing note]]',
      'Inline ' + marker + '[[Target file]]' + marker,
      fence + 'md',
      '[[Target file]]',
      fence,
    ].join('\n');
    const html = await renderMarkdown(
      source,
      undefined,
      undefined,
      undefined,
      target => target.startsWith('Notes/')
        ? 'Notes/Target file.md'
        : null,
    );
    expect(html).toContain('<a href="/Notes/Target%20file.md">Open target</a>');
    expect(html).toContain('[[Missing note]]');
    expect(html).toContain('<code>[[Target file]]</code>');
    expect(html).toContain('<code class="language-md">[[Target file]]</code>');
    expect(source).toContain('[[Notes/Target file.md|Open target]]');
  });
});


describe('rendered Markdown code highlighting', () => {
  const fence = String.fromCharCode(96).repeat(3);

  it('highlights multiline Python and Java fences with Lezer token classes', async () => {
    const html = await renderMarkdown([
      fence + 'python',
      'def greet(name):',
      '    return "Hello " + name',
      fence,
      '',
      fence + 'java',
      'public class Demo {',
      '  public static void main(String[] args) {',
      '    System.out.println("hello");',
      '  }',
      '}',
      fence,
      '',
      fence + 'css',
      '.card {',
      '  color: red;',
      '  display: grid;',
      '}',
      fence,
    ].join('\n'));

    expect(html).toContain('<code class="language-python">');
    expect(html).toContain('<code class="language-java">');
    expect(html).toContain('<code class="language-css">');
    expect(html).toContain('class="tok-propertyName"');
    expect(html).toContain('class="tok-keyword"');
    expect(html).toContain('class="tok-string"');
    expect(html).toContain('def');
    expect(html).toContain('public');
  });

  it.each(['py', 'python3'])('recognizes the %s alias in rendered Preview', async alias => {
    const markdown = fence + alias + '\ndef greet():\n    return 1\n' + fence;
    const html = await renderMarkdown(markdown);
    expect(html).toContain('class="tok-keyword"');
  });

  it('resolves note-owned attachment images to temporary URLs without rewriting Markdown', async () => {
    const markdown = '![photo](attachment:123e4567-e89b-12d3-a456-426614174000)';
    const replacements: Array<[string, string]> = [];
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = (() => 'blob:gitnote-test') as typeof URL.createObjectURL;
    try {
      const html = await renderMarkdown(
        markdown,
        async id => {
          expect(id).toBe('123e4567-e89b-12d3-a456-426614174000');
          return new Blob(['image-bytes'], { type: 'image/png' });
        },
        (placeholder, objectUrl) => replacements.push([placeholder, objectUrl]),
      );
      expect(html).toContain('<img');
      expect(html).toContain('https://gitnote.invalid/attachment/0');
      expect(replacements).toEqual([['https://gitnote.invalid/attachment/0', 'blob:gitnote-test']]);
      expect(markdown).toContain('attachment:123e4567');
    } finally {
      URL.createObjectURL = originalCreate;
    }
  });

  it('does not resolve attachment references when no resolver is supplied', async () => {
    const html = await renderMarkdown('![photo](attachment:123e4567-e89b-12d3-a456-426614174000)');
    expect(html).toContain('attachment:123e4567-e89b-12d3-a456-426614174000');
  });

  it('leaves unknown languages unhighlighted and escapes their code', async () => {
    const html = await renderMarkdown(fence + 'unknown\n<script>alert(1)</script>\n' + fence);
    expect(html).toContain('<code class="language-unknown">&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('tok-keyword');
  });
});


describe('workspace image references', () => {
  it('resolves relative and root-relative workspace images to temporary URLs', async () => {
    const replacements: Array<[string, string]> = [];
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = (() => 'blob:workspace-image-test') as typeof URL.createObjectURL;
    try {
      const html = await renderMarkdown(
        '![relative](../Images/photo.png) ![root](/Shared/diagram.webp)',
        undefined,
        (placeholder, objectUrl) => replacements.push([placeholder, objectUrl]),
        async target => {
          expect(['../Images/photo.png', '/Shared/diagram.webp']).toContain(target);
          return new Blob(['image-bytes'], { type: 'image/png' });
        },
      );
      expect(html).toContain('https://gitnote.invalid/workspace-image/0');
      expect(html).toContain('https://gitnote.invalid/workspace-image/1');
      expect(replacements).toEqual([
        ['https://gitnote.invalid/workspace-image/0', 'blob:workspace-image-test'],
        ['https://gitnote.invalid/workspace-image/1', 'blob:workspace-image-test'],
      ]);
    } finally { URL.createObjectURL = originalCreate; }
  });
  it('leaves external images untouched and marks missing local images', async () => {
    const html = await renderMarkdown(
      '![external](https://example.com/photo.png) ![missing](../Images/missing.png)',
      undefined,
      () => undefined,
      async () => null,
    );
    expect(html).toContain('src="https://example.com/photo.png"');
    expect(html).toContain('<img data-gitnote-image-index="1" src="" alt="missing">');
    expect(html).not.toContain('gitnote.invalid/workspace-image');
  });
});


describe('Lezer task markers', () => {
  it('finds unordered, ordered, nested and blockquoted tasks in document order', async () => {
    const { findTaskMarkers } = await import('./task-markers');
    const source = '- [ ] first\n1. [x] second\n  * [X] nested\n> - [ ] quoted';
    const markers = findTaskMarkers(source);
    expect(markers.map(marker => source[marker.from])).toEqual([' ', 'x', 'X', ' ']);
    expect(markers.map(marker => marker.checked)).toEqual([false, true, true, false]);
  });

  it('excludes fenced code, ordinary text, malformed markers and supports CRLF', async () => {
    const { findTaskMarkers } = await import('./task-markers');
    const fence = String.fromCharCode(96).repeat(3);
    const source = fence + 'md\n- [ ] code\n' + fence + '\ntext [ ]\n- [ ]no\n- [ ] real\r\n- [X] checked';
    const markers = findTaskMarkers(source);
    expect(markers.map(marker => source[marker.from])).toEqual([' ', 'X']);
    expect(markers.map(marker => marker.checked)).toEqual([false, true]);
  });

  it('excludes task-like lines inside blockquoted fenced code', async () => {
    const { findTaskMarkers } = await import('./task-markers');
    const fence = String.fromCharCode(96).repeat(3);
    const source = '> ' + fence + '\n> - [ ] code\n> ' + fence + '\n\n> - [ ] real';
    expect(findTaskMarkers(source)).toHaveLength(1);
  });
});

describe('interactive Markdown task lists', () => {
  it('renders enabled task checkboxes with stable source-order indexes', async () => {
    const fence = String.fromCharCode(96).repeat(3);
    const html = await renderMarkdown('- [ ] first\n1. [x] second\n\n' + fence + 'md\n- [ ] code\n' + fence);
    expect(html).toContain('data-task-index="0"');
    expect(html).toContain('data-task-index="1"');
    expect(html).not.toContain('disabled');
    expect(html).toContain('checked');
  });
});


describe('Markdown image width metadata', () => {
  it('renders persisted image width without exposing the metadata as a tooltip', async () => {
    const html = await renderMarkdown('![diagram](../Images/diagram.png "Diagram title [gitnote-width:320]")');
    expect(html).toContain('data-gitnote-image-index="0"');
    expect(html).toContain('style="width:320px;height:auto;max-width:100%"');
    expect(html).toContain('title="Diagram title"');
    expect(html).not.toContain('gitnote-width');
    expect(html).toContain('markdown-image-resize-handle');
  });
});


describe('external Markdown image policy', () => {
  it('allows HTTP(S) images and protocol-relative URLs while rejecting unsafe targets', () => {
    expect(normalizeExternalImageUrl('https://images.example/photo.png')).toBe('https://images.example/photo.png');
    expect(normalizeExternalImageUrl('http://images.example/photo.png')).toBe('http://images.example/photo.png');
    expect(normalizeExternalImageUrl('//cdn.example/photo.png')).toBe('https://cdn.example/photo.png');
    for (const target of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      'file:///etc/passwd',
      'blob:https://example.com/id',
      'ftp://example.com/photo.png',
      'https://user:password@example.com/photo.png',
      'https://',
    ]) {
      expect(normalizeExternalImageUrl(target)).toBeNull();
    }
  });

  it('sets no-referrer on remote images and renders unsafe targets as blocked placeholders', async () => {
    const html = await renderMarkdown([
      '![remote](https://images.example/photo.png)',
      '![protocol-relative](//cdn.example/photo.png)',
      '![unsafe](javascript:alert(1))',
      '![local](../Images/local.png)',
    ].join(' '));
    expect(html).toContain('src="https://images.example/photo.png"');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('src="https://cdn.example/photo.png"');
    expect(html).toContain('Зовнішнє зображення заблоковано');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('src="../Images/local.png"');
  });
});
