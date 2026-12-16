import { describe, expect, it } from 'vitest';
import {
  createImageWidthChange,
  findMarkdownImageRanges,
  parseGitNoteImageTitle,
} from './image-interactions';

function applyChange(content: string, change: ReturnType<typeof createImageWidthChange>): string {
  if (!change) return content;
  return content.slice(0, change.from) + change.insert + content.slice(change.to);
}

describe('Markdown image interactions', () => {
  it('finds image nodes in source order and excludes code examples', () => {
    const source = [
      '![first](one.png) and ![second](two.png "caption")',
      '`![inline](inline.png)`',
      '~~~md',
      '![fenced](fenced.png)',
      '~~~',
    ].join('\n');
    const ranges = findMarkdownImageRanges(source);
    expect(ranges.map(range => source.slice(range.from, range.to))).toEqual([
      '![first](one.png)',
      '![second](two.png "caption")',
    ]);
  });

  it('adds width metadata while preserving the image destination and existing title', () => {
    const source = '![diagram](../Images/diagram.png "Architecture diagram")';
    const change = createImageWidthChange(source, 0, 320);
    const updated = applyChange(source, change);
    expect(updated).toBe('![diagram](../Images/diagram.png "Architecture diagram [gitnote-width:320]")');
    expect(parseGitNoteImageTitle('Architecture diagram [gitnote-width:320]')).toEqual({
      title: 'Architecture diagram',
      width: 320,
    });
  });

  it('adds width metadata when no title exists and removes it when reset', () => {
    const source = '![photo](attachment:123e4567-e89b-12d3-a456-426614174000)';
    const resized = applyChange(source, createImageWidthChange(source, 0, 240));
    expect(resized).toBe('![photo](attachment:123e4567-e89b-12d3-a456-426614174000 "[gitnote-width:240]")');
    const reset = applyChange(resized, createImageWidthChange(resized, 0, null));
    expect(reset).toBe(source);
  });

  it('preserves a user title when resetting and clamps persisted widths', () => {
    const source = '![photo](photo.png "A title")';
    const resized = applyChange(source, createImageWidthChange(source, 0, 9000));
    expect(resized).toBe('![photo](photo.png "A title [gitnote-width:4096]")');
    expect(applyChange(resized, createImageWidthChange(resized, 0, null))).toBe(source);
  });

  it('does not edit an invalid image index or interpret an out-of-range marker as width', () => {
    expect(createImageWidthChange('plain text', 0, 300)).toBeNull();
    expect(parseGitNoteImageTitle('Caption [gitnote-width:12]')).toEqual({
      title: 'Caption [gitnote-width:12]',
      width: null,
    });
  });
});
