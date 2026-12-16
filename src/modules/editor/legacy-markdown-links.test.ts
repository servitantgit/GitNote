import { describe, expect, it } from 'vitest';
import {
  extractLegacyWikiLinkTargets,
  legacyWikiLinkMatchesPath,
  normalizeLegacyWikiLinkTarget,
  resolveLegacyWikiLinkTarget,
  rewriteLegacyWikiLinksForPreview,
} from './legacy-markdown-links';
import type { WorkspaceLinkTarget } from './wiki-links';

const targets: WorkspaceLinkTarget[] = [
  { path: 'Notes/Target file.md', title: 'Target file' },
  { path: 'Archive/Target file.md', title: 'Archived target' },
  { path: 'Notes/Printer jam.md', title: 'Printer jam' },
  { path: 'Notes/Other.md', title: 'Other' },
  { path: 'Images/photo.png', title: 'photo.png' },
];

describe('MD-Editor legacy wiki links', () => {
  it('normalizes root, relative and bare targets with MD-Editor path rules', () => {
    expect(normalizeLegacyWikiLinkTarget('/Notes/Target%20file.md', 'Archive/Source.md'))
      .toBe('Notes/Target file.md');
    expect(normalizeLegacyWikiLinkTarget('Notes/Target%20file.md', 'Archive/Source.md'))
      .toBe('Notes/Target file.md');
    expect(normalizeLegacyWikiLinkTarget('./Target%20file.md', 'Notes/Source.md'))
      .toBe('Notes/Target file.md');
    expect(normalizeLegacyWikiLinkTarget('..\\Notes\\Target%20file.md', 'Archive/Sub/Source.md'))
      .toBe('Archive/Notes/Target file.md');
    expect(normalizeLegacyWikiLinkTarget('../Notes/Target%20file.md', 'Archive/Sub/Source.md'))
      .toBe('Archive/Notes/Target file.md');
    expect(normalizeLegacyWikiLinkTarget('Printer jam|friendly label', 'Notes/Source.md'))
      .toBe('Printer jam');
  });

  it('ignores external, anchor-only, malformed and workspace-escaping targets', () => {
    expect(normalizeLegacyWikiLinkTarget('https://example.com/note', 'Notes/Source.md')).toBeNull();
    expect(normalizeLegacyWikiLinkTarget('mailto:user@example.com', 'Notes/Source.md')).toBeNull();
    expect(normalizeLegacyWikiLinkTarget('#section', 'Notes/Source.md')).toBeNull();
    expect(normalizeLegacyWikiLinkTarget('../../Outside.md', 'Notes/Source.md')).toBeNull();
    expect(normalizeLegacyWikiLinkTarget('%ZZ', 'Notes/Source.md')).toBeNull();
    expect(normalizeLegacyWikiLinkTarget('./%ZZ.md', 'Notes/Source.md')).toBeNull();
  });

  it('resolves bare names by basename or note title and prefers the source folder', () => {
    expect(resolveLegacyWikiLinkTarget('Printer jam', 'Notes/Source.md', targets))
      .toBe('Notes/Printer jam.md');
    expect(resolveLegacyWikiLinkTarget('Target file', 'Archive/Source.md', targets))
      .toBe('Archive/Target file.md');
  });

  it('resolves explicit root and relative paths, including missing .md extensions', () => {
    expect(resolveLegacyWikiLinkTarget('Notes/Target file', 'Archive/Source.md', targets))
      .toBe('Notes/Target file.md');
    expect(resolveLegacyWikiLinkTarget('./Target file', 'Notes/Source.md', targets))
      .toBe('Notes/Target file.md');
    expect(resolveLegacyWikiLinkTarget('../Notes/Target file', 'Archive/Sub/Source.md', targets))
      .toBe('Archive/Notes/Target file.md');
  });

  it('does not resolve bare targets to non-Markdown files', () => {
    expect(resolveLegacyWikiLinkTarget('photo.png', 'Notes/Source.md', targets)).toBeNull();
  });

  it('matches extensionless and basename targets like the MD-Editor backlinks index', () => {
    expect(legacyWikiLinkMatchesPath('Target file', 'Notes/Target file.md')).toBe(true);
    expect(legacyWikiLinkMatchesPath('Notes/Target file', 'Notes/Target file.md')).toBe(true);
    expect(legacyWikiLinkMatchesPath('target file.MD', 'Notes/Target file.md')).toBe(true);
    expect(legacyWikiLinkMatchesPath('Other', 'Notes/Target file.md')).toBe(false);
  });

  it('extracts wiki links but ignores fenced and inline code examples', () => {
    const fence = String.fromCharCode(96).repeat(3);
    const marker = String.fromCharCode(96);
    const content = [
      '[[Target file|alias]]',
      'Inline ' + marker + '[[Inline example]]' + marker,
      fence + 'md',
      '[[Fenced example]]',
      fence,
      '[[./Relative note]]',
      '[[https://example.com]]',
    ].join('\n');
    expect(extractLegacyWikiLinkTargets(content)).toEqual([
      'Target file',
      './Relative note',
      'https://example.com',
    ]);
  });

  it('rewrites resolvable wiki links only in Preview, preserving code and unresolved source text', () => {
    const fence = String.fromCharCode(96).repeat(3);
    const marker = String.fromCharCode(96);
    const source = [
      '[[Notes/Target file.md|Open target]] and [[Missing note]]',
      'Inline ' + marker + '[[Target file]]' + marker,
      fence + 'md',
      '[[Target file]]',
      fence,
    ].join('\n');
    const rendered = rewriteLegacyWikiLinksForPreview(
      source,
      target => resolveLegacyWikiLinkTarget(target, 'Archive/Source.md', targets),
    );
    expect(rendered).toContain('[Open target](/Notes/Target%20file.md)');
    expect(rendered).toContain('[[Missing note]]');
    expect(rendered).toContain(marker + '[[Target file]]' + marker);
    expect(rendered).toContain(fence + 'md\n[[Target file]]\n' + fence);
    expect(source).toContain('[[Notes/Target file.md|Open target]]');
  });
});
