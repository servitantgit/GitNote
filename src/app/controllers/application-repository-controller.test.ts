import { describe, expect, it, vi } from 'vitest';
import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { GitHubRepositorySelection } from '../../modules/github/GitHubConnectionDialog';
import {
  createApplicationRepositoryController,
  type ApplicationRepositoryControllerDependencies,
} from './application-repository-controller';

const localRepository: WorkspaceRepository = {
  id: 'local-workspace',
  owner: 'local',
  name: 'Локальний робочий простір',
  defaultBranch: 'main',
  selectedBranch: 'main',
};

const initialSnapshot: WorkspaceSnapshot = {
  repositories: [localRepository],
  tabs: [],
  activeRepositoryId: 'local-workspace',
  activeTabId: null,
};

const selection: GitHubRepositorySelection = {
  repository: {
    id: 1,
    name: 'notes',
    full_name: 'owner/notes',
    private: true,
    description: null,
    default_branch: 'main',
    pushed_at: null,
    owner: { login: 'owner' },
    permissions: { push: false },
  },
  branch: 'main',
};

const loadedNote: DocumentRecord = {
  id: 'note-1',
  repositoryId: 'local-workspace',
  title: 'Note',
  content: 'Content',
  path: 'note.md',
  syncState: 'local',
  createdAt: 1,
  updatedAt: 1,
};

function createHarness(overrides: Partial<ApplicationRepositoryControllerDependencies> = {}) {
  let snapshot = initialSnapshot;
  const commands = {
    getSnapshot: vi.fn(() => snapshot),
    replaceWorkspace: vi.fn((next: WorkspaceSnapshot | null) => {
      snapshot = next ?? { repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null };
    }),
    registerRepository: vi.fn((repository: WorkspaceRepository) => {
      const repositories = snapshot.repositories.filter(item => item.id !== repository.id);
      snapshot = { ...snapshot, repositories: [...repositories, repository] };
    }),
    closeTab: vi.fn(),
    openTab: vi.fn(),
    activateRepository: vi.fn((repositoryId: string) => {
      snapshot = { ...snapshot, activeRepositoryId: repositoryId };
    }),
  };
  const dependencies: ApplicationRepositoryControllerDependencies = {
    commands,
    getWorkspace: vi.fn(() => initialSnapshot),
    getAccessToken: vi.fn(() => 'token'),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    prepareRepositoryHead: vi.fn().mockResolvedValue('head-123'),
    loadNotes: vi.fn().mockResolvedValue([loadedNote]),
    setNotes: vi.fn(),
    setSidebarView: vi.fn(),
    setSelectedFolderPath: vi.fn(),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    persistWorkspace: vi.fn().mockResolvedValue(undefined),
    clearRemoteInspection: vi.fn(),
    clearStorageError: vi.fn(),
    closeRepositoryPicker: vi.fn(),
    ...overrides,
  };
  return { controller: createApplicationRepositoryController(dependencies), dependencies, commands, getSnapshot: () => snapshot };
}

describe('application repository controller', () => {
  it('selects the local workspace after flushing pending note saves', async () => {
    const harness = createHarness();
    await harness.controller.selectLocalWorkspace();

    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.commands.activateRepository).toHaveBeenCalledWith('local-workspace');
    expect(harness.dependencies.setSidebarView).toHaveBeenCalledWith('files');
    expect(harness.dependencies.setSelectedFolderPath).toHaveBeenCalledWith('');
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledWith('local-workspace');
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.closeRepositoryPicker).toHaveBeenCalledOnce();
  });

  it('registers and activates the selected branch, then persists the hydrated repository', async () => {
    const harness = createHarness();
    await harness.controller.connectGitHubRepository(selection);

    expect(harness.dependencies.prepareRepositoryHead).toHaveBeenCalledWith(
      'github:owner/notes#main',
      selection,
      undefined,
    );
    expect(harness.commands.registerRepository).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'github:owner/notes#main',
      owner: 'owner',
      name: 'notes',
      selectedBranch: 'main',
      isPrivate: true,
      canPush: false,
      lastKnownHead: 'head-123',
    }));
    expect(harness.commands.activateRepository).toHaveBeenLastCalledWith('github:owner/notes#main');
    expect(harness.dependencies.setNotes).toHaveBeenCalledWith([loadedNote]);
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledWith('github:owner/notes#main');
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.closeRepositoryPicker).toHaveBeenCalledOnce();
  });

  it('keeps the repository picker open when changing branches', async () => {
    const harness = createHarness();
    await harness.controller.connectGitHubRepository({ ...selection, branch: 'develop' }, false);

    expect(harness.dependencies.prepareRepositoryHead).toHaveBeenCalledWith(
      'github:owner/notes#develop',
      { ...selection, branch: 'develop' },
      undefined,
    );
    expect(harness.dependencies.closeRepositoryPicker).not.toHaveBeenCalled();
  });

  it('restores the previous Zustand snapshot when remote repository preparation fails', async () => {
    const error = new Error('manifest failed');
    const harness = createHarness({
      prepareRepositoryHead: vi.fn().mockRejectedValue(error),
    });

    await expect(harness.controller.connectGitHubRepository(selection)).rejects.toBe(error);

    expect(harness.commands.replaceWorkspace).toHaveBeenCalledWith(initialSnapshot);
    expect(harness.dependencies.closeRepositoryPicker).not.toHaveBeenCalled();
    expect(harness.dependencies.persistWorkspace).not.toHaveBeenCalled();
  });

  it('does not connect before workspace hydration or without a GitHub token', async () => {
    const notReady = createHarness({ getWorkspace: vi.fn(() => null) });
    await expect(notReady.controller.connectGitHubRepository(selection)).rejects.toThrow('Авторизація GitHub відсутня.');
    expect(notReady.dependencies.flushPendingNoteSaves).not.toHaveBeenCalled();

    const noToken = createHarness({ getAccessToken: vi.fn(() => null) });
    await expect(noToken.controller.connectGitHubRepository(selection)).rejects.toThrow('Авторизація GitHub відсутня.');
    expect(noToken.dependencies.flushPendingNoteSaves).not.toHaveBeenCalled();
  });
});
