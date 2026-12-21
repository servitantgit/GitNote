import { describe, expect, it } from 'vitest';
import { isInsideCode, linkFromPaste } from './paste-link';

describe('linkFromPaste', () => {
  it('wraps selected text in a Markdown link', () => {
    expect(linkFromPaste('документація', 'https://example.com/docs')).toBe('[документація](https://example.com/docs)');
  });

  it('uses angle brackets when the URL contains parentheses', () => {
    expect(linkFromPaste('wiki', 'https://example.com/a_(b)')).toBe('[wiki](<https://example.com/a_(b)>)');
  });

  it('rejects non-URL clipboard text and empty or multiline selections', () => {
    expect(linkFromPaste('text', 'not a url')).toBeNull();
    expect(linkFromPaste('', 'https://example.com')).toBeNull();
    expect(linkFromPaste('two\nlines', 'https://example.com')).toBeNull();
    expect(linkFromPaste('https://old.example', 'https://example.com')).toBeNull();
  });

  it('does not linkify inside code', () => {
    expect(linkFromPaste('text', 'https://example.com', true)).toBeNull();
  });
});

describe('isInsideCode', () => {
  it('detects fenced blocks and inline spans', () => {
    const fenced = 'before\n```\ncode here\n```\nafter';
    expect(isInsideCode(fenced, fenced.indexOf('code'))).toBe(true);
    expect(isInsideCode(fenced, fenced.indexOf('after'))).toBe(false);
    const inline = 'a `code` b';
    expect(isInsideCode(inline, inline.indexOf('code'))).toBe(true);
    expect(isInsideCode(inline, inline.indexOf(' b'))).toBe(false);
  });
});
