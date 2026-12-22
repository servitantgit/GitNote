import { describe, expect, it } from 'vitest';
import { safeHref } from './url';

// Regression coverage for the upstream v0.21 security fix: script links must
// never render as clickable hrefs, including entity-obfuscated forms.
describe('safeHref', () => {
  it('rejects javascript: links in plain and obfuscated forms', () => {
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('javascript&colon;alert(1)')).toBeUndefined();
    expect(safeHref('java\tscript:alert(1)')).toBeUndefined();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
  });

  it('keeps ordinary links', () => {
    expect(safeHref('https://example.com')).toBe('https://example.com');
    expect(safeHref('mailto:a@example.com')).toBe('mailto:a@example.com');
    expect(safeHref('#bookmark')).toBe('#bookmark');
    expect(safeHref('notes/page.md')).toBe('notes/page.md');
  });
});
