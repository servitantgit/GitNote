import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import type { RemoteRepositoryInspection } from '../../core/domain/remote-repository';
import { GitHubClient } from '../../infrastructure/github/github-client';
import { inspectRemoteRepository } from '../../infrastructure/github/remote-repository-inspection';
import { readWorkingTree } from '../../infrastructure/storage/local-working-tree';

export interface RemoteInspectionWorkflowInput {
  repository: WorkspaceRepository;
  workspace: WorkspaceSnapshot | null;
  notes: DocumentRecord[];
  binaryDocuments: BinaryDocumentRecord[];
  binaryDirtyById: Record<string, boolean>;
  accessToken: string | null;
  flushPendingNoteSaves(): Promise<void>;
}

export interface RemoteInspectionWorkflowDependencies {
  readWorkingTree(repositoryId: string, notes: DocumentRecord[]): Promise<WorkingTreeChange[]>;
  inspect(
    client: GitHubClient,
    repositoryId: string,
    branch: string,
    expectedHead: string,
    localChanges: WorkingTreeChange[],
  ): Promise<RemoteRepositoryInspection>;
  createClient(token: string, owner: string, repository: string): GitHubClient;
}

/** Builds a remote inspection from saved note changes and unsaved binary-document changes. */
export async function inspectRemoteWorkspace(
  input: RemoteInspectionWorkflowInput,
  dependencies: RemoteInspectionWorkflowDependencies = {
    readWorkingTree,
    inspect: inspectRemoteRepository,
    createClient: (token, owner, repository) => new GitHubClient(token, owner, repository),
  },
): Promise<RemoteRepositoryInspection> {
  const { repository, workspace, notes, binaryDocuments, binaryDirtyById, accessToken, flushPendingNoteSaves } = input;
  if (repository.id === 'local-workspace') {
    throw new Error('Віддалена перевірка недоступна для локального робочого простору.');
  }
  await flushPendingNoteSaves();
  if (!accessToken) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');

  const branch = repository.selectedBranch ?? repository.defaultBranch;
  const expectedHead = workspace?.repositories.find(item => item.id === repository.id)?.lastKnownHead ?? '';
  const client = dependencies.createClient(accessToken, repository.owner, repository.name);
  const localChanges = await dependencies.readWorkingTree(repository.id, notes);
  const unsavedBinaryChanges: WorkingTreeChange[] = binaryDocuments
    .filter(document => document.repositoryId === repository.id && document.path && binaryDirtyById[document.id])
    .map(document => ({
      id: `modified:${document.id}`,
      kind: 'modified',
      documentId: document.id,
      documentKind: 'binary',
      path: document.path!,
      baseSha: document.baseSha,
    }));
  return dependencies.inspect(client, repository.id, branch, expectedHead, [...localChanges, ...unsavedBinaryChanges]);
}
