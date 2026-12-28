import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, searchDocuments, binaryDocumentList, binaryDocumentRead } = vi.hoisted(() => {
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
  return {
    records,
    searchDocuments,
    binaryDocumentList: vi.fn(async () => []),
    binaryDocumentRead: vi.fn(async () => { throw new Error('unexpected binary read'); }),
  };
});

vi.mock('../../infrastructure/storage/database', () => ({ database: { searchDocuments } }));
vi.mock('../../infrastructure/storage/local-document-source', () => ({
  binaryDocumentSource: { list: binaryDocumentList, read: binaryDocumentRead },
}));

import {
  findTextMatches,
  MAX_REMOTE_SEARCH_FILE_BYTES,
  searchWorkspaceDocuments,
  warmRemoteSearchIndex,
} from './search-service';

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
    binaryDocumentRead.mockReset();
    binaryDocumentRead.mockRejectedValue(new Error('unexpected binary read'));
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

  it('finds a note by file name even when the content never contains the query', async () => {
    const report = await searchWorkspaceDocuments('local-workspace', [
      { ...note('agent', 'local-workspace', 'instructions for assistants'), title: 'agent.md', path: 'docs/agent.md' },
      note('other', 'local-workspace', 'unrelated text'),
    ], 'agent');
    expect(report.results.map(result => result.documentId)).toEqual(['agent']);
    expect(report.results[0].snippet).toBe('docs/agent.md');
  });

  it('does not index sensitive Markdown note content and purges a stale cache entry', async () => {
    records.set('env-note', {
      id: 'env-note', repositoryId: 'local-workspace', documentType: 'note',
      title: '.env', path: '.env.md', format: 'markdown', text: 'needle secret',
      grams: [], workspaceGrams: [], sourceUpdatedAt: 1,
    });
    const report = await searchWorkspaceDocuments('local-workspace', [
      { ...note('env-note', 'local-workspace', 'needle secret'), title: '.env', path: '.env.md' },
      note('public', 'local-workspace', 'needle public'),
    ], 'needle');
    expect(report.results.map(result => result.documentId)).toEqual(['public']);
    expect(report.skipped).toContainEqual({ reason: 'sensitive', count: 1, examples: ['.env.md'] });
    expect(records.has('env-note')).toBe(false);
  });

  it('finds a remote-only file by path before it is ever opened', async () => {
    const report = await searchWorkspaceDocuments('github:owner/repo#main', [], 'agent', undefined, [
      { id: 'node-1', repositoryId: 'github:owner/repo#main', path: 'docs/agent.md', name: 'agent.md', kind: 'file' },
      { id: 'node-2', repositoryId: 'github:owner/repo#main', path: 'docs/other.md', name: 'other.md', kind: 'file' },
      { id: 'node-3', repositoryId: 'local-workspace', path: 'agent.md', name: 'agent.md', kind: 'file' },
    ]);
    expect(report.results.map(result => result.path)).toEqual(['docs/agent.md']);
  });

  it('searches content of unopened remote files and caches them by blob SHA', async () => {
    const readTextBlob = vi.fn(async () => 'the needle lives in an unopened file');
    const remote = {
      files: [{ path: 'docs/agent.md', sha: 'sha-1', size: 38, kind: 'note' as const }],
      readTextBlob,
    };
    const first = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(first.results.map(result => result.path)).toEqual(['docs/agent.md']);
    expect(readTextBlob).toHaveBeenCalledTimes(1);
    const second = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(second.results.map(result => result.path)).toEqual(['docs/agent.md']);
    expect(readTextBlob).toHaveBeenCalledTimes(1);
  });

  it('searches content of an unopened remote .txt file', async () => {
    const readTextBlob = vi.fn(async () => 'needle inside plain text');
    const remote = {
      files: [{ path: 'docs/notes.txt', sha: 'txt-sha', size: 24, kind: 'binary' as const }],
      readTextBlob,
    };
    const report = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(report.results).toHaveLength(1);
    expect(report.results[0]).toMatchObject({
      path: 'docs/notes.txt',
      documentType: 'binary',
      format: 'text',
    });
    expect(readTextBlob).toHaveBeenCalledOnce();
  });

  it('searches an unopened remote .gitignore but never fetches .env contents', async () => {
    const readTextBlob = vi.fn(async () => 'needle in gitignore');
    const remote = {
      files: [
        { path: '.gitignore', sha: 'ignore-sha', size: 19, kind: 'binary' as const },
        { path: '.env', sha: 'env-sha', size: 19, kind: 'binary' as const },
      ],
      readTextBlob,
    };
    const report = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(report.results.map(result => result.path)).toEqual(['.gitignore']);
    expect(readTextBlob).toHaveBeenCalledOnce();
    expect(readTextBlob).toHaveBeenCalledWith('ignore-sha', { force: undefined, background: false });
  });

  it('searches unopened remote CSV and code, but never fetches secret dotfiles', async () => {
    const readTextBlob = vi.fn(async () => 'needle in remote text');
    const remote = {
      files: [
        { path: 'data.csv', sha: 'csv-sha', size: 21, kind: 'binary' as const },
        { path: 'src/app.ts', sha: 'ts-sha', size: 21, kind: 'binary' as const },
        { path: '.npmrc', sha: 'npmrc-sha', size: 21, kind: 'binary' as const },
        { path: '.envrc', sha: 'envrc-sha', size: 21, kind: 'binary' as const },
      ],
      readTextBlob,
    };
    const report = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(report.results.map(result => result.path).sort()).toEqual(['data.csv', 'src/app.ts']);
    expect(report.results.find(result => result.path === 'data.csv')?.format).toBe('csv');
    expect(readTextBlob).toHaveBeenCalledTimes(2);
  });

  it('warmup indexes unopened remote files once and dedupes concurrent runs', async () => {
    const readTextBlob = vi.fn(async () => 'warm needle');
    const remote = {
      files: [{ path: 'docs/agent.md', sha: 'sha-1', size: 11, kind: 'note' as const }],
      readTextBlob,
    };
    const [a, b] = await Promise.all([
      warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote),
      warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote),
    ]);
    expect(a).toBe(b);
    expect(readTextBlob).toHaveBeenCalledTimes(1);
    expect(readTextBlob).toHaveBeenCalledWith('sha-1', { force: undefined, background: true });
    // Search after warmup needs no fetch.
    const report = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(report.results.map(result => result.path)).toEqual(['docs/agent.md']);
    expect(readTextBlob).toHaveBeenCalledTimes(1);
    // Manual force refresh refetches despite matching SHA.
    await warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote, { force: true });
    expect(readTextBlob).toHaveBeenCalledTimes(2);
  });

  it('stale warmup stops fetching after a repository switch', async () => {
    const readTextBlob = vi.fn(async () => 'warm needle');
    const remote = {
      files: [{ path: 'docs/agent.md', sha: 'sha-1', size: 11, kind: 'note' as const }],
      readTextBlob,
    };
    const report = await warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote, { isCurrent: () => false });
    expect(report.cancelled).toBe(true);
    expect(readTextBlob).not.toHaveBeenCalled();
  });


  it('explicit search queues behind a cancelled background run and still finds the unopened file', async () => {
    let current = true;
    let releaseFirstFetch!: () => void;
    const readTextBlob = vi.fn()
      .mockImplementationOnce(() => new Promise<string>(resolve => {
        releaseFirstFetch = () => resolve('needle from cancelled background fetch');
      }))
      .mockResolvedValueOnce('needle from explicit search'); // must stay unused: cache adoption avoids a refetch
    const remote = {
      files: [{ path: 'docs/agent.md', sha: 'sha-1', size: 32, kind: 'note' as const }],
      readTextBlob,
    };

    const background = warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote, {
      isCurrent: () => current,
    });
    await vi.waitFor(() => expect(readTextBlob).toHaveBeenCalledOnce());
    current = false;
    const explicitSearch = searchWorkspaceDocuments(
      'github:owner/repo#main', [], 'needle', undefined, [], remote,
    );
    releaseFirstFetch();

    await expect(background).resolves.toMatchObject({ cancelled: true });
    const report = await explicitSearch;
    expect(report.results.map(result => result.path)).toEqual(['docs/agent.md']);
    expect(readTextBlob).toHaveBeenCalledOnce();
  });

  it('re-enabling background indexing queues a fresh run behind the cancelled one', async () => {
    let current = true;
    let releaseFirstFetch!: () => void;
    const readTextBlob = vi.fn()
      .mockImplementationOnce(() => new Promise<string>(resolve => {
        releaseFirstFetch = () => resolve('needle from cancelled background fetch');
      }))
      .mockResolvedValueOnce('needle after re-enable'); // must stay unused: cache adoption avoids a refetch
    const remote = {
      files: [{ path: 'docs/agent.md', sha: 'sha-1', size: 27, kind: 'note' as const }],
      readTextBlob,
    };

    const cancelledRun = warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote, {
      isCurrent: () => current,
    });
    await vi.waitFor(() => expect(readTextBlob).toHaveBeenCalledOnce());
    current = false;
    const resumedRun = warmRemoteSearchIndex('github:owner/repo#main', new Set(), remote, {
      isCurrent: () => true,
    });
    releaseFirstFetch();

    await expect(cancelledRun).resolves.toMatchObject({ cancelled: true });
    await expect(resumedRun).resolves.toMatchObject({ cancelled: false, completed: 1 });
    expect(readTextBlob).toHaveBeenCalledOnce();
    const report = await searchWorkspaceDocuments('github:owner/repo#main', [], 'needle', undefined, [], remote);
    expect(report.results.map(result => result.path)).toEqual(['docs/agent.md']);
    expect(readTextBlob).toHaveBeenCalledOnce();
  });

  it('reports every remote skipped-content reason instead of implying full coverage', async () => {
    const readTextBlob = vi.fn(async (sha: string) => {
      if (sha === 'broken-sha') throw new Error('blob unavailable');
      return 'needle in the one checked remote file';
    });
    const remote = {
      files: [
        { path: 'docs/checked.md', sha: 'ok-sha', size: 10, kind: 'note' as const },
        { path: 'docs/broken.txt', sha: 'broken-sha', size: 10, kind: 'binary' as const },
        { path: 'docs/report.xlsx', sha: 'xlsx-sha', size: 10, kind: 'binary' as const },
        { path: 'docs/huge.md', sha: 'huge-sha', size: MAX_REMOTE_SEARCH_FILE_BYTES + 1, kind: 'note' as const },
        { path: '.env', sha: 'env-sha', size: 10, kind: 'binary' as const },
        { path: 'docs/manual.pdf', sha: 'pdf-sha', size: 10, kind: 'binary' as const },
        { path: 'assets/photo.png', sha: 'png-sha', size: 10, kind: 'binary' as const },
        { path: 'Empty/.gitkeep', sha: 'keep-sha', size: 0, kind: 'binary' as const },
      ],
      readTextBlob,
    };
    const nodes = remote.files.map((file, index) => ({
      id: `node-${index}`,
      repositoryId: 'github:owner/repo#main',
      path: file.path,
      name: file.path.split('/').at(-1)!,
      kind: 'file',
    }));

    const report = await searchWorkspaceDocuments(
      'github:owner/repo#main', [], 'needle', undefined, nodes, remote,
    );

    expect(report.results.map(result => result.path)).toEqual(['docs/checked.md']);
    expect(readTextBlob.mock.calls.map(call => call[0]).sort()).toEqual(['broken-sha', 'ok-sha']);
    expect(Object.fromEntries(report.skipped.map(group => [group.reason, group]))).toMatchObject({
      'unopened-office': { count: 1, examples: ['docs/report.xlsx'] },
      'remote-too-large': { count: 1, examples: ['docs/huge.md'] },
      sensitive: { count: 1, examples: ['.env'] },
      pdf: { count: 1, examples: ['docs/manual.pdf'] },
      unsupported: { count: 1, examples: ['assets/photo.png'] },
      error: { count: 1, examples: ['docs/broken.txt: blob unavailable'] },
    });
    expect(report.skippedPdfCount).toBe(1);
    expect(report.errors).toEqual(['docs/broken.txt: blob unavailable']);

    // Skipped content is still findable by name/path, without pretending
    // the XLSX body was checked.
    const byName = await searchWorkspaceDocuments(
      'github:owner/repo#main', [], 'report.xlsx', undefined, nodes, remote,
    );
    expect(byName.results.map(result => result.path)).toEqual(['docs/report.xlsx']);
    expect(byName.skipped).toContainEqual(expect.objectContaining({ reason: 'unopened-office', count: 1 }));
  });

  it('reports local sensitive, PDF, unsupported and extraction-error skips and purges stale sensitive text', async () => {
    const metas = [
      { id: 'pdf-1', repositoryId: 'local-workspace', title: 'manual.pdf', path: 'manual.pdf', mediaType: 'application/pdf', size: 3, syncState: 'local', createdAt: 1, updatedAt: 1 },
      { id: 'env-1', repositoryId: 'local-workspace', title: '.env', path: '.env', mediaType: 'text/plain', size: 3, syncState: 'local', createdAt: 1, updatedAt: 1 },
      { id: 'png-1', repositoryId: 'local-workspace', title: 'photo.png', path: 'photo.png', mediaType: 'image/png', size: 3, syncState: 'local', createdAt: 1, updatedAt: 1 },
      { id: 'docx-1', repositoryId: 'local-workspace', title: 'broken.docx', path: 'broken.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 3, syncState: 'local', createdAt: 1, updatedAt: 1 },
      { id: 'txt-1', repositoryId: 'local-workspace', title: 'ok.txt', path: 'ok.txt', mediaType: 'text/plain', size: 3, syncState: 'local', createdAt: 1, updatedAt: 1 },
    ];
    binaryDocumentList.mockResolvedValue(metas as never);
    binaryDocumentRead.mockImplementation((async (id: string) => {
      if (id === 'docx-1') throw new Error('corrupt Office file');
      const meta = metas.find(item => item.id === id)!;
      return { ...meta, content: new Blob(['needle in local text']) } as never;
    }) as never);
    records.set('env-1', {
      id: 'env-1', repositoryId: 'local-workspace', documentType: 'binary',
      title: '.env', path: '.env', format: 'text', text: 'needle secret',
      grams: [], workspaceGrams: [], sourceUpdatedAt: 1,
    });

    const report = await searchWorkspaceDocuments('local-workspace', [], 'needle');

    expect(report.results.map(result => result.path)).toEqual(['ok.txt']);
    expect(records.has('env-1')).toBe(false);
    expect(Object.fromEntries(report.skipped.map(group => [group.reason, group.count]))).toEqual({
      sensitive: 1,
      pdf: 1,
      unsupported: 1,
      error: 1,
    });
    expect(report.errors).toEqual(['broken.docx: corrupt Office file']);
  });

  it('names unopened GitHub content as unavailable when no remote source can be loaded', async () => {
    const report = await searchWorkspaceDocuments(
      'owner/repo', [], 'needle', undefined, [
        { id: 'n1', repositoryId: 'owner/repo', path: 'docs/note.md', name: 'note.md', kind: 'file' },
        { id: 'n2', repositoryId: 'owner/repo', path: 'docs/table.xlsx', name: 'table.xlsx', kind: 'file' },
        { id: 'n3', repositoryId: 'owner/repo', path: '.env', name: '.env', kind: 'file' },
      ], null,
    );
    expect(report.results).toEqual([]);
    expect(Object.fromEntries(report.skipped.map(group => [group.reason, group.examples]))).toEqual({
      'unopened-office': ['docs/table.xlsx'],
      sensitive: ['.env'],
      'remote-unavailable': ['docs/note.md'],
    });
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

describe('findTextMatches', () => {
  it('finds case-insensitive matches and counts repeated occurrences', () => {
    expect(findTextMatches('First phrase, then PHRASE again.', 'phrase')).toEqual({
      count: 2,
      snippet: 'First phrase, then PHRASE again.',
      ranges: [{ from: 6, to: 12 }, { from: 19, to: 25 }],
    });
  });

  it('returns a useful excerpt around a match in long content', () => {
    const content = 'x'.repeat(100) + 'Needle in the document' + 'y'.repeat(100);
    const result = findTextMatches(content, 'needle');
    expect(result?.snippet).toContain('Needle in the document');
    expect(result?.snippet.startsWith('…')).toBe(true);
    expect(result?.snippet.endsWith('…')).toBe(true);
  });

  it('does not treat an empty query as a match', () => {
    expect(findTextMatches('some text', '   ')).toBeNull();
  });
});
