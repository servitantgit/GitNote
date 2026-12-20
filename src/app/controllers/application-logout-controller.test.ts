import { describe, expect, it, vi } from 'vitest';
import type { DocumentRecord } from '../../core/domain/document-source';
import { LEGACY_WELCOME_NOTE_CONTENT } from '../welcome-note';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import { buildWorkingTree, type WorkingTreeChange } from '../../core/domain/working-tree';
import {
  createApplicationLogoutController,
  type ApplicationLogoutControllerDependencies,
  type ApplicationLogoutState,
} from './application-logout-controller';

const note: DocumentRecord = {
  id: 'note-1',
  repositoryId: 'local-workspace',
  title: 'Note',
  content: 'Content',
  path: 'note.md',
  syncState: 'local',
  createdAt: 1,
  updatedAt: 1,
};

const workspace: WorkspaceSnapshot = {
  repositories: [
    { id: 'local-workspace', owner: 'local', name: 'Local', defaultBranch: 'main', selectedBranch: 'main' },
    { id: 'github:owner/notes#main', owner: 'owner', name: 'notes', defaultBranch: 'main', selectedBranch: 'main' },
  ],
  tabs: [],
  activeRepositoryId: 'local-workspace',
  activeTabId: null,
};

const cleanState: ApplicationLogoutState = {
  saveState: 'saved',
  binaryUiState: {},
  workingTreeCommitting: false,
  remoteChecking: false,
  remoteOpenLoadingCount: 0,
  logoutInProgress: false,
  githubConnectionOpen: false,
  workspace,
  notes: [note],
};

function createHarness(
  overrides: Partial<ApplicationLogoutControllerDependencies> = {},
  stateOverrides: Partial<ApplicationLogoutState> = {},
) {
  const events: string[] = [];
  const dependencies: ApplicationLogoutControllerDependencies = {
    localRepositoryId: 'local-workspace',
    getState: vi.fn(() => ({ ...cleanState, ...stateOverrides })),
    listBinaryDocuments: vi.fn().mockResolvedValue([]),
    readWorkingTree: vi.fn().mockResolvedValue([]),
    countAttachments: vi.fn().mockResolvedValue(0),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    setStorageError: vi.fn(),
    setLogoutInProgress: vi.fn((value: boolean) => { events.push(value ? 'logout-started' : 'logout-reset'); }),
    lockDatabaseWrites: vi.fn(() => { events.push('lock-writes'); }),
    unlockDatabaseWrites: vi.fn(() => { events.push('unlock-writes'); }),
    invalidatePendingSave: vi.fn(() => { events.push('invalidate-save'); }),
    invalidateRemoteOpen: vi.fn(() => { events.push('invalidate-remote'); }),
    announceLogout: vi.fn(() => { events.push('announce'); }),
    clearBrowserData: vi.fn(async () => { events.push('clear-data'); }),
    clearAccessToken: vi.fn(() => { events.push('clear-token'); }),
    closeDatabase: vi.fn(() => { events.push('close-database'); }),
    redirectToLogin: vi.fn(() => { events.push('redirect'); }),
    ...overrides,
  };
  return { controller: createApplicationLogoutController(dependencies), dependencies, events };
}

describe('application logout controller', () => {
  it('blocks logout while an application operation is still active', async () => {
    const harness = createHarness({}, { remoteChecking: true });

    await harness.controller.logout();

    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(
      'Спочатку дочекайтеся завершення поточної операції, а потім вийдіть з акаунта.',
    );
    expect(harness.dependencies.listBinaryDocuments).not.toHaveBeenCalled();
    expect(harness.dependencies.requestConfirmation).not.toHaveBeenCalled();
    expect(harness.dependencies.clearBrowserData).not.toHaveBeenCalled();
  });

  it('blocks logout while a binary document is saving', async () => {
    const harness = createHarness({}, {
      binaryUiState: { 'binary-1': { dirty: true, saveState: 'saving' } },
    });

    await harness.controller.logout();

    expect(harness.dependencies.setStorageError).toHaveBeenCalledOnce();
    expect(harness.dependencies.requestConfirmation).not.toHaveBeenCalled();
  });


  it('does not warn about the untouched welcome note created automatically during startup', async () => {
    const welcomeNote: DocumentRecord = {
      id: 'welcome-note',
      repositoryId: 'local-workspace',
      title: 'Моя перша нотатка',
      content: LEGACY_WELCOME_NOTE_CONTENT,
      path: 'welcome-note.md',
      syncState: 'local',
      createdAt: 1,
      updatedAt: 1,
    };
    const harness = createHarness({
      readWorkingTree: vi.fn(async (_repositoryId: string, currentNotes: DocumentRecord[]) => buildWorkingTree([], currentNotes.map(current => ({
        id: current.id,
        path: current.path!,
        kind: 'note' as const,
        syncState: current.syncState,
        baseSha: current.baseSha,
      })))),
    }, { notes: [welcomeNote] });

    await harness.controller.logout();

    expect(harness.dependencies.readWorkingTree).toHaveBeenCalledWith('local-workspace', []);
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Завершити сеанс і очистити локальний кеш GitNotes?',
    }));
    expect(harness.dependencies.clearBrowserData).toHaveBeenCalledOnce();
  });

  it('still warns when the automatically created welcome note has been edited', async () => {
    const editedWelcomeNote: DocumentRecord = {
      id: 'welcome-note',
      repositoryId: 'local-workspace',
      title: 'Моя перша нотатка',
      content: '# Моя перша нотатка\\n\\nUser edit',
      path: 'welcome-note.md',
      syncState: 'dirty',
      createdAt: 1,
      updatedAt: 2,
    };
    const harness = createHarness({
      readWorkingTree: vi.fn(async (_repositoryId: string, currentNotes: DocumentRecord[]) => buildWorkingTree([], currentNotes.map(current => ({
        id: current.id,
        path: current.path!,
        kind: 'note' as const,
        syncState: current.syncState,
        baseSha: current.baseSha,
      })))),
    }, { notes: [editedWelcomeNote] });

    await harness.controller.logout();

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Є локальні дані, які ще не збережені в GitHub. Якщо продовжити, їх буде видалено з цього браузера.',
      details: expect.stringContaining('Документів і файлових змін, не збережених у GitHub: 1.'),
    }));
  });

  it('shows the unsaved-data warning and leaves the session intact when confirmation is declined', async () => {
    const changes: WorkingTreeChange[] = [{
      id: 'modified:note-1',
      kind: 'modified',
      documentId: 'note-1',
      documentKind: 'note',
      path: 'note.md',
    }];
    const harness = createHarness({
      readWorkingTree: vi.fn().mockResolvedValue(changes),
      countAttachments: vi.fn().mockResolvedValue(2),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, {
      binaryUiState: { 'binary-1': { dirty: true, saveState: 'error' } },
    });

    await harness.controller.logout();

    expect(harness.dependencies.readWorkingTree).toHaveBeenCalledTimes(2);
    expect(harness.dependencies.readWorkingTree).toHaveBeenCalledWith('local-workspace', [note]);
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Вийти з акаунта?',
      message: 'Є локальні дані, які ще не збережені в GitHub. Якщо продовжити, їх буде видалено з цього браузера.',
      details: expect.stringContaining('Документів і файлових змін, не збережених у GitHub: 2.'),
    }));
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      details: expect.stringContaining('Вкладень, які зараз зберігаються лише в браузері: 2.'),
    }));
    expect(harness.dependencies.setLogoutInProgress).not.toHaveBeenCalled();
    expect(harness.dependencies.clearBrowserData).not.toHaveBeenCalled();
  });

  it('clears app-managed data and credentials only after explicit confirmation', async () => {
    const harness = createHarness();

    await harness.controller.logout();

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Завершити сеанс і очистити локальний кеш GitNotes?',
    }));
    expect(harness.events).toEqual([
      'logout-started',
      'lock-writes',
      'invalidate-save',
      'invalidate-remote',
      'announce',
      'clear-data',
      'clear-token',
      'close-database',
      'redirect',
    ]);
  });

  it('restores logout state and reports cleanup failures without clearing credentials', async () => {
    const failure = new Error('storage unavailable');
    const harness = createHarness({
      clearBrowserData: vi.fn().mockRejectedValue(failure),
    });

    await harness.controller.logout();

    expect(harness.dependencies.setLogoutInProgress).toHaveBeenNthCalledWith(1, true);
    expect(harness.dependencies.unlockDatabaseWrites).toHaveBeenCalledOnce();
    expect(harness.dependencies.setLogoutInProgress).toHaveBeenNthCalledWith(2, false);
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(
      'Не вдалося безпечно завершити вихід. Повторіть спробу. storage unavailable',
    );
    expect(harness.dependencies.clearAccessToken).not.toHaveBeenCalled();
    expect(harness.dependencies.closeDatabase).not.toHaveBeenCalled();
    expect(harness.dependencies.redirectToLogin).not.toHaveBeenCalled();
  });
});
