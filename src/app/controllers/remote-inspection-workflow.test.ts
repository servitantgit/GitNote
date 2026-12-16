import { describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import type { RemoteRepositoryInspection } from '../../core/domain/remote-repository';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import { inspectRemoteWorkspace } from './remote-inspection-workflow';

const repository = {
  id: 'github:owner/notes#develop',
  owner: 'owner',
  name: 'notes',
  defaultBranch: 'main',
  selectedBranch: 'develop',
  isPrivate: true,
  lastKnownHead: 'head-old',
} as WorkspaceRepository;

const workspace = {
  repositories: [repository],
  tabs: [],
  activeRepositoryId: repository.id,
  activeTabId: null,
} as WorkspaceSnapshot;

const note = { id: 'note-1', repositoryId: repository.id, path: 'note.md' } as DocumentRecord;
const binary = { id: 'binary-1', repositoryId: repository.id, path: 'sheet.xlsx', baseSha: 'binary-base' } as BinaryDocumentRecord;
const noteChange: WorkingTreeChange = {
  id: 'modified:note-1',
  kind: 'modified',
  documentId: 'note-1',
  documentKind: 'note',
  path: 'note.md',
  baseSha: 'note-base',
};
const inspection: RemoteRepositoryInspection = {
  headSha: 'head-new',
  hasNewCommits: true,
  changes: [],
};

function createHarness(overrides: {
  accessToken?: string | null;
  repository?: WorkspaceRepository;
  readChanges?: WorkingTreeChange[];
} = {}) {
  const flushPendingNoteSaves = vi.fn().mockResolvedValue(undefined);
  const readWorkingTree = vi.fn().mockResolvedValue(overrides.readChanges ?? [noteChange]);
  const inspect = vi.fn().mockResolvedValue(inspection);
  const createClient = vi.fn(() => ({}) as GitHubClient);
  const input = {
    repository: overrides.repository ?? repository,
    workspace,
    notes: [note],
    binaryDocuments: [binary],
    binaryDirtyById: { 'binary-1': true },
    accessToken: overrides.accessToken === undefined ? 'token' : overrides.accessToken,
    flushPendingNoteSaves,
  };
  return {
    input,
    flushPendingNoteSaves,
    readWorkingTree,
    inspect,
    createClient,
    dependencies: { readWorkingTree, inspect, createClient },
  };
}

describe('inspectRemoteWorkspace', () => {
  it('flushes notes and inspects the selected branch with note and unsaved binary changes', async () => {
    const harness = createHarness();

    await expect(inspectRemoteWorkspace(harness.input, harness.dependencies)).resolves.toBe(inspection);

    expect(harness.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.createClient).toHaveBeenCalledWith('token', 'owner', 'notes');
    expect(harness.readWorkingTree).toHaveBeenCalledWith(repository.id, [note]);
    expect(harness.inspect).toHaveBeenCalledWith(
      expect.anything(),
      repository.id,
      'develop',
      'head-old',
      [
        noteChange,
        {
          id: 'modified:binary-1',
          kind: 'modified',
          documentId: 'binary-1',
          documentKind: 'binary',
          path: 'sheet.xlsx',
          baseSha: 'binary-base',
        },
      ],
    );
  });

  it('does not inspect a remote repository without a GitHub access token', async () => {
    const harness = createHarness({ accessToken: null });

    await expect(inspectRemoteWorkspace(harness.input, harness.dependencies))
      .rejects.toThrow('Авторизація GitHub відсутня.');
    expect(harness.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.createClient).not.toHaveBeenCalled();
    expect(harness.readWorkingTree).not.toHaveBeenCalled();
  });

  it('does not allow remote inspection of the local workspace', async () => {
    const harness = createHarness({
      repository: {
        ...repository,
        id: 'local-workspace',
      },
    });

    await expect(inspectRemoteWorkspace(harness.input, harness.dependencies))
      .rejects.toThrow('Віддалена перевірка недоступна');
    expect(harness.flushPendingNoteSaves).not.toHaveBeenCalled();
    expect(harness.inspect).not.toHaveBeenCalled();
  });

  it('propagates a local save failure without starting the remote inspection', async () => {
    const error = new Error('local save failed');
    const harness = createHarness();
    harness.input.flushPendingNoteSaves = vi.fn().mockRejectedValue(error);

    await expect(inspectRemoteWorkspace(harness.input, harness.dependencies)).rejects.toBe(error);
    expect(harness.createClient).not.toHaveBeenCalled();
    expect(harness.inspect).not.toHaveBeenCalled();
  });
});
