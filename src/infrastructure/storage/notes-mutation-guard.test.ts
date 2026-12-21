import { describe, expect, it } from 'vitest';

/**
 * Invariant: no production path mutates Markdown notes bypassing the
 * centralized store functions that maintain the link index and generation
 * in the same transaction. Files below are audited call sites that either
 * maintain the index transactionally or only touch sync metadata
 * (baseSha/syncState), which cannot change index targets.
 */
const AUDITED = new Set([
  '/src/app/App.tsx', // welcome note: notes+index+versions in one transaction
  '/src/infrastructure/github/commit-working-tree.ts', // sync metadata only
  '/src/infrastructure/storage/local-document-source.ts', // centralized document source
  '/src/infrastructure/storage/local-workspace-file-system.ts', // VFS + index maintenance
  '/src/infrastructure/storage/remote-workspace-conflicts.ts', // re-indexes after resolution
]);

const sources = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

describe('notes mutation guard', () => {
  it('finds no direct database.notes mutations outside audited call sites', () => {
    const offenders = Object.entries(sources).flatMap(([path, text]) => {
      if (AUDITED.has(path) || /\.test\.(ts|tsx)$/.test(path)) return [];
      return /database\.notes\.(put|add|update|delete|bulkPut|bulkAdd|bulkDelete)\b/.test(text)
        ? [path] : [];
    });
    expect(offenders).toEqual([]);
  });
});
