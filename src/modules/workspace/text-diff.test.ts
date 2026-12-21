import { describe, expect, it } from 'vitest';
import { unifiedDiff } from './text-diff';

describe('unifiedDiff', () => {
  it('shows added and removed lines with context', () => {
    const lines = unifiedDiff('a\nb\nc', 'a\nB\nc\nd');
    expect(lines.filter(l => l.kind === 'removed').map(l => l.text)).toEqual(['-b']);
    expect(lines.filter(l => l.kind === 'added').map(l => l.text)).toEqual(['+B', '+d']);
  });
  it('added file is all additions, deleted file all removals', () => {
    expect(unifiedDiff('', 'x\ny').every(l => l.kind === 'added')).toBe(true);
    expect(unifiedDiff('x\ny', '').every(l => l.kind === 'removed')).toBe(true);
  });
  it('collapses distant context', () => {
    const before = Array.from({ length: 30 }, (_, i) => `line${i}`).join('\n');
    const after = before.replace('line15', 'changed');
    const lines = unifiedDiff(before, after);
    expect(lines.some(l => l.kind === 'hunk')).toBe(true);
    expect(lines.length).toBeLessThan(15);
  });
});
