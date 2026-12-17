import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, searchDocuments, binaryDocumentList } = vi.hoisted(() => {
  const records = new Map<string, Record<string, any>>();
  const rowsFor = (field: string, value: unknown) => [...records.values()].filter(record => {
    if (field === 'repositoryId') return record.repositoryId === value;
    if (field === 'workspaceGrams') return (record.workspaceGrams ?? []).includes(value);
    return false;
  });
  const searchDocuments = {
    where: (field: string) => ({
      equals: (value: unknown) => ({
        count: async () => rowsFor(field, value).length,
        toArray: async () => rowsFor(field, value),
        primaryKeys: async () => rowsFor(field, value).map(record => record.id),
      }),
      anyOf: (values: unknown[]) => ({
        toArray: async () => [...records.values()].filter(record =>
          (record.workspaceGrams ?? []).some((gram: string) => values.includes(gram))),
      }),
    }),
    get: async (id: string) => records.get(id),
    put: async (record: Record<string, any>) => { records.set(record.id, record); },
    update: async (id: string, updates: Record<string, any>) => {
      const current = records.get(id);
      if (current) records.set(id, { ...current, ...updates });
      return current ? 1 : 0;
    },
    delete: async (id: string) => { records.delete(id); },
    bulkDelete: async (ids: string[]) => { ids.forEach(id => records.delete(id)); },
  };
  return { records, searchDocuments, binaryDocumentList: vi.fn(async () => []) };
});

vi.mock('../../infrastructure/storage/database', () => ({ database: { searchDocuments } }));
vi.mock('../../infrastructure/storage/local-document-source', () => ({
  binaryDocumentSource: { list: binaryDocumentList, read: vi.fn() },
}));

import { searchWorkspaceDocuments } from './search-service';

function note(id: string, repositoryId: string, content: string) {
  return {
    id, repositoryId, title: id, content, path: `${id}.md`,
    syncState: 'local' as const, createdAt: 1, updatedAt: 1,
  };
}

describe('workspace-scoped document search', () => {
  beforeEach(() => {
    records.clear();
    binaryDocumentList.mockReset();
    binaryDocumentList.mockResolvedValue([]);
  });

  it('returns only documents from the requested workspace and preserves other workspace indexes', async () => {
    records.set('remote-note', {
      id: 'remote-note', repositoryId: 'github:owner/repo#main', documentType: 'note',
      title: 'remote-note', path: 'remote-note.md', format: 'markdown', text: 'needle in remote',
      grams: [], workspaceGrams: [], sourceUpdatedAt: 1,
    });

    const report = await searchWorkspaceDocuments('local-workspace', [
      note('local-note', 'local-workspace', 'needle in local'),
      note('remote-note', 'github:owner/repo#main', 'needle in remote'),
    ], 'needle');

    expect(report.results.map(result => result.documentId)).toEqual(['local-note']);
    expect(records.get('remote-note')?.repositoryId).toBe('github:owner/repo#main');
  });

  it('scopes the one-character fallback query to the requested workspace', async () => {
    records.set('remote-note', {
      id: 'remote-note', repositoryId: 'github:owner/repo#main', documentType: 'note',
      title: 'remote-note', path: 'remote-note.md', format: 'markdown', text: 'x',
      grams: [], workspaceGrams: [], sourceUpdatedAt: 1,
    });

    const report = await searchWorkspaceDocuments('local-workspace', [
      note('local-note', 'local-workspace', 'x'),
      note('remote-note', 'github:owner/repo#main', 'x'),
    ], 'x');

    expect(report.results.map(result => result.documentId)).toEqual(['local-note']);
  });
});
