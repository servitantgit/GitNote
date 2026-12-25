import { useEffect, useMemo } from 'react';
import { createRemoteDocumentRefreshController, type RemoteDocumentRefreshDependencies } from '../controllers/remote-document-refresh-controller';
import { createRemoteWorkspaceSyncController, type RemoteWorkspaceSyncDependencies } from '../controllers/remote-workspace-sync-controller';
import { createWorkspaceTreeOperationsController, type WorkspaceTreeOperationsDependencies } from '../controllers/workspace-tree-operations-controller';
import { createBinaryDocumentOperationsController, type BinaryDocumentOperationsDependencies } from '../controllers/binary-document-operations-controller';
import { createGitHubCommitWorkflowController, type GitHubCommitWorkflowDependencies } from '../controllers/github-commit-workflow-controller';
import { createDocumentOpenWorkflowController, type DocumentOpenWorkflowDependencies } from '../controllers/document-open-workflow-controller';
import { createNoteDocumentOperationsController, type NoteDocumentOperationsDependencies } from '../controllers/note-document-operations-controller';
import {
  createApplicationLogoutController,
  type ApplicationLogoutControllerDependencies,
  type ApplicationLogoutMode,
} from '../controllers/application-logout-controller';
import {
  initializeApplicationWorkspace,
  type ApplicationStartupDependencies,
  type ApplicationStartupResult,
} from '../controllers/application-startup';
import {
  createApplicationRepositoryController,
  type ApplicationRepositoryCommands,
  type ApplicationRepositoryController,
  type ApplicationRepositoryControllerDependencies,
} from '../controllers/application-repository-controller';

export interface ApplicationControllerOptions {
  commands: ApplicationRepositoryCommands;
  startup: ApplicationStartupDependencies;
  repository: Omit<ApplicationRepositoryControllerDependencies, 'commands'>;
  logout: ApplicationLogoutControllerDependencies;
  remoteDocumentRefresh: RemoteDocumentRefreshDependencies;
  remoteWorkspaceSync: RemoteWorkspaceSyncDependencies;
  treeOperations: WorkspaceTreeOperationsDependencies;
  binaryDocumentOperations: BinaryDocumentOperationsDependencies;
  githubCommitWorkflows: GitHubCommitWorkflowDependencies;
  documentOpen: DocumentOpenWorkflowDependencies;
  noteDocumentOperations: NoteDocumentOperationsDependencies;
  onStartupPreferencesLoaded(preferences: ApplicationStartupResult['preferences']): void;
  onStartupLoaded(result: ApplicationStartupResult): void;
  onStartupError(error: unknown): void;
  onStartupComplete(): void;
}

/** Coordinates startup and repository use cases outside the rendering component. */
export function useApplicationController({
  commands,
  startup,
  repository,
  logout,
  remoteDocumentRefresh,
  remoteWorkspaceSync,
  treeOperations,
  binaryDocumentOperations,
  githubCommitWorkflows,
  documentOpen,
  noteDocumentOperations,
  onStartupPreferencesLoaded,
  onStartupLoaded,
  onStartupError,
  onStartupComplete,
}: ApplicationControllerOptions): {
  repository: ApplicationRepositoryController;
  logout(mode?: ApplicationLogoutMode): Promise<void>;
  remote: {
    refreshDocument: ReturnType<typeof createRemoteDocumentRefreshController>;
    inspectRemoteRepository: ReturnType<typeof createRemoteWorkspaceSyncController>['inspectRemoteRepository'];
    autoRefreshRemoteRepository: ReturnType<typeof createRemoteWorkspaceSyncController>['autoRefreshRemoteRepository'];
    refreshRemoteRepository: ReturnType<typeof createRemoteWorkspaceSyncController>['refreshRemoteRepository'];
    resolveRemoteConflict: ReturnType<typeof createRemoteWorkspaceSyncController>['resolveRemoteConflict'];
  };
  tree: ReturnType<typeof createWorkspaceTreeOperationsController>;
  binaryDocuments: ReturnType<typeof createBinaryDocumentOperationsController>;
  githubCommits: ReturnType<typeof createGitHubCommitWorkflowController>;
  documentOpen: ReturnType<typeof createDocumentOpenWorkflowController>;
  noteDocuments: ReturnType<typeof createNoteDocumentOperationsController>;
} {
  useEffect(() => {
    let cancelled = false;
    void initializeApplicationWorkspace(commands, startup, {
      isCancelled: () => cancelled,
      onPreferencesLoaded: onStartupPreferencesLoaded,
      onWorkspaceLoaded: onStartupLoaded,
    })
      .then(result => {
        if (cancelled || !result) return;
        onStartupComplete();
      })
      .catch(error => {
        if (cancelled) return;
        onStartupError(error);
      });
    return () => {
      cancelled = true;
    };
  }, [commands, startup, onStartupComplete, onStartupError, onStartupLoaded, onStartupPreferencesLoaded]);

  const repositoryController = useMemo(
    () => createApplicationRepositoryController({ commands, ...repository }),
    [commands, repository],
  );
  const remoteDocumentRefreshController = useMemo(
    () => createRemoteDocumentRefreshController(remoteDocumentRefresh),
    [remoteDocumentRefresh],
  );
  const remoteWorkspaceSyncController = useMemo(
    () => createRemoteWorkspaceSyncController(remoteWorkspaceSync),
    [remoteWorkspaceSync],
  );
  const treeOperationsController = useMemo(
    () => createWorkspaceTreeOperationsController(treeOperations),
    [treeOperations],
  );
  const binaryDocumentOperationsController = useMemo(
    () => createBinaryDocumentOperationsController(binaryDocumentOperations),
    [binaryDocumentOperations],
  );
  const githubCommitWorkflowController = useMemo(
    () => createGitHubCommitWorkflowController(githubCommitWorkflows),
    [githubCommitWorkflows],
  );
  const documentOpenWorkflowController = useMemo(
    () => createDocumentOpenWorkflowController(documentOpen),
    [documentOpen],
  );
  const noteDocumentOperationsController = useMemo(
    () => createNoteDocumentOperationsController(noteDocumentOperations),
    [noteDocumentOperations],
  );
  const logoutController = useMemo(
    () => createApplicationLogoutController(logout),
    [logout],
  );

  return useMemo(
    () => ({
      repository: repositoryController,
      logout: logoutController.logout,
      remote: {
        refreshDocument: remoteDocumentRefreshController,
        ...remoteWorkspaceSyncController,
      },
      tree: treeOperationsController,
      binaryDocuments: binaryDocumentOperationsController,
      githubCommits: githubCommitWorkflowController,
      documentOpen: documentOpenWorkflowController,
      noteDocuments: noteDocumentOperationsController,
    }),
    [repositoryController, logoutController, remoteDocumentRefreshController, remoteWorkspaceSyncController, treeOperationsController, binaryDocumentOperationsController, githubCommitWorkflowController, documentOpenWorkflowController, noteDocumentOperationsController],
  );
}
