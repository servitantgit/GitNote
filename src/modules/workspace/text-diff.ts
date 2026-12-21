export interface DiffLine { text: string; oldLine: number | null; newLine: number | null; kind: 'added' | 'removed' | 'context' | 'hunk'; }

/** Unified diff with 3 lines of context. LCS-based; huge files fall back to whole-file replace. */
export function unifiedDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  type Op = { kind: 'context' | 'added' | 'removed'; text: string; oldLine: number | null; newLine: number | null };
  const ops: Op[] = [];
  if (a.length * b.length > 4_000_000) {
    a.forEach((text, i) => ops.push({ kind: 'removed', text: `-${text}`, oldLine: i + 1, newLine: null }));
    b.forEach((text, i) => ops.push({ kind: 'added', text: `+${text}`, oldLine: null, newLine: i + 1 }));
  } else {
    const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { ops.push({ kind: 'context', text: ` ${a[i]}`, oldLine: i + 1, newLine: j + 1 }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ kind: 'removed', text: `-${a[i]}`, oldLine: i + 1, newLine: null }); i++; }
      else { ops.push({ kind: 'added', text: `+${b[j]}`, oldLine: null, newLine: j + 1 }); j++; }
    }
    while (i < a.length) { ops.push({ kind: 'removed', text: `-${a[i]}`, oldLine: i + 1, newLine: null }); i++; }
    while (j < b.length) { ops.push({ kind: 'added', text: `+${b[j]}`, oldLine: null, newLine: j + 1 }); j++; }
  }
  const CONTEXT = 3;
  const keep = ops.map((op, idx) => op.kind !== 'context' || ops.some((o, k) => o.kind !== 'context' && Math.abs(k - idx) <= CONTEXT));
  const result: DiffLine[] = [];
  let skipping = false;
  ops.forEach((op, idx) => {
    if (!keep[idx]) { if (!skipping) { result.push({ text: '⋯', oldLine: null, newLine: null, kind: 'hunk' }); skipping = true; } return; }
    skipping = false;
    result.push(op);
  });
  return result;
}
