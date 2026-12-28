import { describe, expect, it } from 'vitest';

/**
 * Invariant: no production path mutates Markdown notes bypassing the
 * centralized store functions that maintain the link index and generation
 * in the same transaction.
 *
 * This is an occurrence allowlist, not a file allowlist: every direct
 * notes-table mutation in audited files is counted, so adding one more —
 * even in an already audited file — fails until it is re-audited here.
 * Alias and dynamic table access are never allowed.
 */
const AUDITED_OCCURRENCES: Record<string, number> = {
  // Welcome note: notes+index+versions in one transaction.
  '/src/app/App.tsx': 1,
  // Sync metadata only (baseSha/syncState); cannot change index targets.
  '/src/infrastructure/github/commit-working-tree.ts': 2,
  // Schema migration upgrade function.
  '/src/infrastructure/storage/database.ts': 1,
  // Centralized document source; CAS write, remove and create maintain the
  // index in the same transaction.
  '/src/infrastructure/storage/local-document-source.ts': 5,
  // VFS operations with index maintenance; deletion-snapshot restore re-indexes restored Markdown.
  // Targeted remote-change apply marks conflicts, updates/moves clean notes (re-indexed after),
  // and deletes clean remote-deleted notes (index entry removed after).
  // Import replace writes the note and re-indexes it in the same transaction.
  '/src/infrastructure/storage/local-workspace-file-system.ts': 18,
  // Conflict resolution re-indexes after applying the chosen version.
  '/src/infrastructure/storage/remote-workspace-conflicts.ts': 6,
  // Discard unpublished change: reverts/restores a note to its base blob and re-indexes it.
  '/src/infrastructure/storage/discard-working-tree-change.ts': 3,
};

const MUTATION = /(?:\.notes|\bnotesTable)\.(?:put|add|update|delete|bulkPut|bulkAdd|bulkDelete)\s*\(/g;
const DYNAMIC_TABLE = /\.table\(\s*['"]notes['"]\s*\)\s*\.(?:put|add|update|delete|bulkPut|bulkAdd|bulkDelete)\s*\(/;
const ALIAS_ASSIGNMENT = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[\w$.]*\.notes\b/g;
const DESTRUCTURED = /(?:const|let|var)\s*\{[^}]*\bnotes\b[^}]*\}\s*=/;

const sources = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

describe('notes mutation guard', () => {
  it('allows only audited direct notes-table mutations, by exact occurrence count', () => {
    const offenders: string[] = [];
    for (const [path, text] of Object.entries(sources)) {
      if (/\.test\.(ts|tsx)$/.test(path)) continue;
      const count = [...text.matchAll(MUTATION)].length;
      const allowed = AUDITED_OCCURRENCES[path] ?? 0;
      if (count !== allowed) {
        offenders.push(`${path}: ${count} direct notes mutations, ${allowed} audited`);
      }
      if (DYNAMIC_TABLE.test(text)) offenders.push(`${path}: dynamic notes table access`);
      if (DESTRUCTURED.test(text) && /\bnotes\.(?:put|add|update|delete|bulk)/.test(text)) {
        offenders.push(`${path}: destructured notes table mutation`);
      }
      for (const alias of text.matchAll(ALIAS_ASSIGNMENT)) {
        const name = alias[1];
        if (new RegExp(`\\b${name}\\.(?:put|add|update|delete|bulkPut|bulkAdd|bulkDelete)\\s*\\(`).test(text)) {
          offenders.push(`${path}: notes table alias "${name}" mutated`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
