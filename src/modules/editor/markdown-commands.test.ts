import { describe, expect, it } from 'vitest';
import { createLink, prefixLines, toggleHeading, wrapSelection } from './markdown-commands';

describe('Markdown editing commands', () => {
  it('wraps selected text and preserves the inner selection', () => {
    expect(wrapSelection('hello world', { from: 6, to: 11 }, '**', '**')).toEqual({
      text: 'hello **world**', selection: { from: 8, to: 13 },
    });
  });
  it('inserts and selects a placeholder for an empty selection', () => {
    expect(wrapSelection('hello', { from: 5, to: 5 }, '`', '`', 'код')).toEqual({
      text: 'hello`код`', selection: { from: 6, to: 9 },
    });
  });
  it('prefixes only the lines covered by a selection', () => {
    expect(prefixLines('one\ntwo\nthree', { from: 1, to: 8 }, '> ')).toEqual({
      text: '> one\n> two\nthree', selection: { from: 0, to: 11 },
    });
  });
  it('adds and toggles a heading marker', () => {
    expect(toggleHeading('Title\nBody', { from: 2, to: 2 }, 2).text).toBe('## Title\nBody');
    expect(toggleHeading('## Title\nBody', { from: 3, to: 3 }, 2).text).toBe('Title\nBody');
  });
  it('handles a selection at the start of a document', () => {
    expect(prefixLines('\nsecond', { from: 0, to: 0 }, '- ').text).toBe('- \nsecond');
  });
  it('adds a heading to an empty first line without inserting an extra newline', () => {
    expect(toggleHeading('\nsecond', { from: 0, to: 0 }, 1)).toEqual({
      text: '# \nsecond',
      selection: { from: 0, to: 2 },
    });
  });
});


describe('Markdown link command', () => {
  it('wraps selected text in a link and keeps the label selected', () => {
    expect(createLink('read this', { from: 5, to: 9 }, 'https://example.com')).toEqual({
      text: 'read [this](https://example.com)',
      selection: { from: 6, to: 10 },
    });
  });

  it('inserts and selects a placeholder when there is no selection', () => {
    expect(createLink('start', { from: 5, to: 5 }, 'https://example.com')).toEqual({
      text: 'start[текст посилання](https://example.com)',
      selection: { from: 6, to: 21 },
    });
  });

  it('encodes spaces and parentheses in the URL', () => {
    expect(createLink('link', { from: 0, to: 4 }, 'https://example.com/a folder/(draft)')?.text)
      .toBe('[link](https://example.com/a%20folder/%28draft%29)');
  });

  it('rejects empty addresses and unsafe URL schemes', () => {
    expect(createLink('link', { from: 0, to: 4 }, '  ')).toBeNull();
    expect(createLink('link', { from: 0, to: 4 }, 'javascript:alert(1)')).toBeNull();
    expect(createLink('link', { from: 0, to: 4 }, 'data:text/html,test')).toBeNull();
  });

  it('allows relative paths, fragments, email and telephone links', () => {
    for (const target of ['./notes/one.md', '../image.png', '#section', 'mailto:user@example.com', 'tel:+48123456789']) {
      expect(createLink('link', { from: 0, to: 4 }, target)).not.toBeNull();
    }
  });
});
