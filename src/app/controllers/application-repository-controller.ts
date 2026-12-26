import type { DocumentRecord } from '../../core/domain/document-source';
import {
  githubBranchWorkspaceId,
  githubRepositoryCanPush,
  type WorkspaceRepository,
  type WorkspaceSnapshot,
} from '../../core/domain/workspace';
import type { GitHubRepositorySelection } from '../../modules/github/GitHubConnectionDialog';
import type { ApplicationWorkspaceCommands } from './application-startup';

export interface ApplicationRepositoryCommands extends ApplicationWorkspaceCommands {
  activateRepository(repositoryId: string): void;
}

export interface ApplicationRepositoryControllerDependencies {
  commands: ApplicationRepositoryCommands;
  getWorkspace(): WorkspaceSnapshot | null;
  getAccessToken(): string | null;
  flushPendingNoteSaves(): Promise<void>;
  prepareRepositoryHead(
    repositoryId: string,
    selection: GitHubRepositorySelection,
    existing: WorkspaceRepository | undefined,
  ): Promise<string | undefined>;
  loadNotes(): Promise<DocumentRecord[]>;
  setNotes(notes: DocumentRecord[]): void;
  setSidebarView(view: 'files' | 'git' | 'history'): void;
  setSelectedFolderPath(path: string): void;
  refreshFileNodes(repositoryId: string): Promise<void>;
  persistWorkspace(): Promise<void>;
  clearRemoteInspection(): void;
  clearStorageError(): void;
  closeRepositoryPicker(): void;
}

export interface ApplicationRepositoryController {
  selectLocalWorkspace(): Promise<void>;
  connectGitHubRepository(selection: GitHubRepositorySelection, closePicker?: boolean): Promise<void>;
}

/** Owns repository selection and connection workflows, including rollback on failed remote hydration. */
export function createApplicationRepositoryController(
  dependencies: ApplicationRepositoryControllerDependencies,
): ApplicationRepositoryController {
  const {
    commands,
    getWorkspace,
    getAccessToken,
    flushPendingNoteSaves,
    prepareRepositoryHead,
    loadNotes,
    setNotes,
    setSidebarView,
    setSelectedFolderPath,
    refreshFileNodes,
    persistWorkspace,
    clearRemoteInspection,
    clearStorageError,
    closeRepositoryPicker,
  } = dependencies;

  return {
    async selectLocalWorkspace() {
      await flushPendingNoteSaves();
      if (!getWorkspace()) throw new Error('Робочий простір ще не готовий.');
      commands.activateRepository('local-workspace');
      setSidebarView('files');
      setSelectedFolderPath('');
      await refreshFileNodes('local-workspace');
      await persistWorkspace();
      clearStorageError();
      closeRepositoryPicker();
    },

    async connectGitHubRepository(selection, closePicker = true) {
      const token = getAccessToken();
      const workspace = getWorkspace();
      if (!workspace || !token) {
        throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      }

      await flushPendingNoteSaves();
      const previousSnapshot = commands.getSnapshot();
      const repository = selection.repository;
      const repositoryId = githubBranchWorkspaceId(repository.owner.login, repository.name, selection.branch);
      const existing = previousSnapshot.repositories.find(item => item.id === repositoryId);
      if (!existing) {
        commands.registerRepository({
          id: repositoryId,
          owner: repository.owner.login,
          name: repository.name,
          defaultBranch: repository.default_branch,
          selectedBranch: selection.branch,
          isPrivate: repository.private,
          canPush: githubRepositoryCanPush(repository),
          archived: repository.archived,
        });
      }
      commands.activateRepository(repositoryId);

      let headSha: string | undefined;
      try {
        headSha = await prepareRepositoryHead(repositoryId, selection, existing);
        setNotes(await loadNotes());
      } catch (error) {
        commands.replaceWorkspace(previousSnapshot);
        throw error;
      }

      commands.registerRepository({
        id: repositoryId,
        owner: repository.owner.login,
        name: repository.name,
        defaultBranch: repository.default_branch,
        selectedBranch: selection.branch,
        isPrivate: repository.private,
        canPush: githubRepositoryCanPush(repository),
        archived: repository.archived,
        lastKnownHead: headSha,
      });
      commands.activateRepository(repositoryId);
      setSelectedFolderPath('');
      await refreshFileNodes(repositoryId);
      await persistWorkspace();
      clearRemoteInspection();
      if (closePicker) closeRepositoryPicker();
    },
  };
}
