import { describe, expect, it, vi } from 'vitest';
import type { DocumentRecord } from '../../core/domain/document-source';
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
    redirectAfterLogout: vi.fn(() => { events.push('redirect'); }),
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
      content: '# Моя перша нотатка',
      path: 'welcome-note.md',
      syncState: 'local',
      createdAt: 1,
      updatedAt: 1,
    };
    const harness = createHarness({
      readWorkingTree: vi.fn(async (repositoryId: string, currentNotes: DocumentRecord[]) => buildWorkingTree([], currentNotes.filter(current => current.repositoryId === repositoryId).map(current => ({
        id: current.id,
        path: current.path!,
        kind: 'note' as const,
        syncState: current.syncState,
        baseSha: current.baseSha,
      })))),
    }, { notes: [welcomeNote] });

    await harness.controller.logout('all');

    expect(harness.dependencies.readWorkingTree).toHaveBeenCalledWith('local-workspace', []);
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Завершити сеанс і очистити всі локальні дані GitNotes?',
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
      readWorkingTree: vi.fn(async (repositoryId: string, currentNotes: DocumentRecord[]) => buildWorkingTree([], currentNotes.filter(current => current.repositoryId === repositoryId).map(current => ({
        id: current.id,
        path: current.path!,
        kind: 'note' as const,
        syncState: current.syncState,
        baseSha: current.baseSha,
      })))),
    }, { notes: [editedWelcomeNote] });

    await harness.controller.logout('all');

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Є локальні дані цього браузера, яких немає на GitHub. Якщо продовжити, їх буде видалено назавжди.',
      details: expect.stringContaining('Локальні дані цього браузера, які буде очищено:\n• «Моя перша нотатка» — welcome-note.md'),
    }));
    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.details).not.toContain('Документів із локальними змінами');
  });

  it('lists which repository, document and change will be lost, and leaves the session intact when declined', async () => {
    const githubNote: DocumentRecord = {
      id: 'github-note-1',
      repositoryId: 'github:owner/notes#main',
      title: 'План',
      content: 'Draft',
      path: 'docs/plan.md',
      syncState: 'dirty',
      createdAt: 1,
      updatedAt: 2,
    };
    const githubChanges: WorkingTreeChange[] = [
      { id: 'modified:github-note-1', kind: 'modified', documentId: 'github-note-1', documentKind: 'note', path: 'docs/plan.md' },
      { id: 'deleted:old', kind: 'deleted', documentId: 'old', documentKind: 'note', path: 'old.md' },
      {
        id: 'renamed:draft', kind: 'renamed', documentId: 'draft', documentKind: 'note',
        path: 'final.md', previousPath: 'draft.md', modifiedAfterRename: true,
      },
      { id: 'added:new', kind: 'added', documentId: 'new', documentKind: 'note', path: 'new.md' },
    ];
    const harness = createHarness({
      listBinaryDocuments: vi.fn().mockResolvedValue([{
        id: 'binary-1', repositoryId: 'github:owner/notes#main', title: 'Звіт', path: 'docs/report.docx',
      }]),
      readWorkingTree: vi.fn(async (repositoryId: string) => (repositoryId === 'local-workspace'
        ? [{ id: 'added:note-1', kind: 'added', documentId: 'note-1', documentKind: 'note', path: 'note.md' } satisfies WorkingTreeChange]
        : githubChanges)),
      countAttachments: vi.fn().mockResolvedValue(2),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, {
      notes: [note, githubNote],
      binaryUiState: { 'binary-1': { dirty: true, saveState: 'error' } },
    });

    await harness.controller.logout('all');

    expect(harness.dependencies.readWorkingTree).toHaveBeenCalledTimes(2);
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Вийти й очистити всі дані?',
      message: 'Є зміни, які ще не збережено на GitHub. Якщо продовжити, їх буде видалено з цього браузера назавжди.',
    }));
    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.details).toContain('Змін ще не збережено на GitHub: 5.');
    expect(confirmation.details).toContain([
      'owner/notes (гілка main):',
      '• змінено: docs/plan.md («План»)',
      '• видалено локально: old.md',
      '• перейменовано й змінено: draft.md → final.md',
      '• додано: new.md',
      '• змінено, ще не збережено: docs/report.docx («Звіт»)',
    ].join('\n'));
    expect(confirmation.details).toContain('Локальні дані цього браузера, які буде очищено:\n• «Note» — note.md');
    expect(confirmation.details).toContain('Вкладень, які зараз зберігаються лише в браузері: 2.');
    expect(confirmation.details).not.toContain('Документів із локальними змінами');
    expect(harness.dependencies.setLogoutInProgress).not.toHaveBeenCalled();
    expect(harness.dependencies.clearBrowserData).not.toHaveBeenCalled();
  });

  it('names a dirty binary document even when its repository is no longer in the workspace', async () => {
    const harness = createHarness({
      listBinaryDocuments: vi.fn().mockResolvedValue([{
        id: 'binary-orphan', repositoryId: 'github:other/repo#feature%2Fx', title: 'Таблиця', path: 'data/table.xlsx',
      }]),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, {
      notes: [],
      binaryUiState: { 'binary-orphan': { dirty: true, saveState: 'pending' } },
    });

    await harness.controller.logout();

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.details).toContain('other/repo (гілка feature/x):\n• змінено, ще не збережено: data/table.xlsx («Таблиця»)');
  });

  it('caps a long change list instead of flooding the dialog', async () => {
    const changes: WorkingTreeChange[] = Array.from({ length: 60 }, (_, index) => ({
      id: `modified:note-${index}`,
      kind: 'modified',
      documentId: `note-${index}`,
      documentKind: 'note',
      path: `file-${String(index).padStart(2, '0')}.md`,
    }));
    const harness = createHarness({
      readWorkingTree: vi.fn(async (repositoryId: string) => (repositoryId === 'local-workspace' ? [] : changes)),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, { notes: [] });

    await harness.controller.logout();

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.details).toContain('Змін ще не збережено на GitHub: 60.');
    expect(confirmation.details).toContain('• змінено: file-00.md');
    expect(confirmation.details).toContain('• змінено: file-49.md');
    expect(confirmation.details).toContain('…і ще 10 змін');
    expect(confirmation.details).not.toContain('file-59.md');
  });

  it('clears app-managed data and credentials only after explicit confirmation', async () => {
    const harness = createHarness();

    await harness.controller.logout();

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Завершити сеанс GitHub? Локальний робочий простір залишиться на цьому пристрої.',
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

  it('GitHub logout keeps local workspace out of the loss list', async () => {
    const harness = createHarness({
      readWorkingTree: vi.fn(async (repositoryId: string) => repositoryId === 'local-workspace'
        ? [{ id: 'added:note-1', kind: 'added', documentId: 'note-1', documentKind: 'note', path: 'note.md' } satisfies WorkingTreeChange]
        : []),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await harness.controller.logout('github');
    expect(harness.dependencies.readWorkingTree).not.toHaveBeenCalledWith('local-workspace', expect.anything());
    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.title).toBe('Вийти з GitHub?');
    expect(confirmation.details).toContain('Локальний робочий простір залишиться');
    expect(confirmation.details).not.toContain('• «Note» — note.md');
    expect(harness.dependencies.countAttachments).toHaveBeenCalledWith('github');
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
    expect(harness.dependencies.redirectAfterLogout).not.toHaveBeenCalled();
  });
});

describe('local workspace unsaved-state honesty', () => {
  const demoNote: DocumentRecord = {
    id: 'demo-note', repositoryId: 'local-workspace', title: 'Демонстраційна вкладка',
    content: '# Демонстраційна вкладка\n\nЦе демонстраційний документ GitNotes. Тут можна спробувати редагування Markdown і перегляд документа.\n\n**Цю вкладку можна безпечно закрити.** Вона не містить ваших даних і не впливає на інші документи.\n\n- Source: редагування Markdown\n- Live: Source і Preview поруч із синхронізованою прокруткою\n- Preview: режим читання\n',
    path: 'Демонстраційна вкладка.md', syncState: 'local', createdAt: 1, updatedAt: 99,
  };
  const autosavedLocalNote: DocumentRecord = {
    ...note, title: 'Локальний план', content: 'Уже в IndexedDB', path: 'local-plan.md',
    // Legacy/in-memory syncState must not turn an autosaved local note into
    // a GitHub-unpublished or browser-unsaved change.
    syncState: 'dirty', updatedAt: 100,
  };

  it('does not warn about unchanged, opened, autosaved or demo local notes on GitHub logout', async () => {
    const harness = createHarness({
      readWorkingTree: vi.fn(async () => []),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, { notes: [demoNote, autosavedLocalNote], unsavedNoteIds: [] });

    await harness.controller.logout('github');

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.message).toBe('Завершити сеанс GitHub? Локальний робочий простір залишиться на цьому пристрої.');
    expect(confirmation.details).not.toContain('Демонстраційна вкладка');
    expect(confirmation.details).not.toContain('Локальний план');
    expect(confirmation.details).not.toContain('незбережені локальні');
    expect(harness.dependencies.readWorkingTree).not.toHaveBeenCalledWith('local-workspace', expect.anything());
  });

  it('names a genuinely unsaved local edit separately from GitHub-unpublished changes', async () => {
    const harness = createHarness({
      readWorkingTree: vi.fn(async () => []),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, { notes: [autosavedLocalNote], unsavedNoteIds: [autosavedLocalNote.id] });

    await harness.controller.logout('github');

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.message).toContain('локальні правки, які ще не збережено навіть у цьому браузері');
    expect(confirmation.details).toContain('Незбережені локальні правки:');
    expect(confirmation.details).toContain('«Локальний план» — local-plan.md');
    expect(confirmation.details).not.toContain('ще не збережено на GitHub:');
    expect(confirmation.details).toContain('уже збережений локальний робочий простір залишиться');
  });

  it('names a dirty local binary on GitHub logout instead of silently counting it as cache', async () => {
    const harness = createHarness({
      listBinaryDocuments: vi.fn().mockResolvedValue([{
        id: 'local-binary', repositoryId: 'local-workspace', title: 'Локальний звіт', path: 'report.docx',
      }]),
      readWorkingTree: vi.fn(async () => []),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, {
      notes: [],
      binaryUiState: { 'local-binary': { dirty: true, saveState: 'pending' } },
    });

    await harness.controller.logout('github');

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.message).toContain('локальні правки');
    expect(confirmation.details).toContain('«Локальний звіт» — report.docx');
  });

  it('does not list the pristine demo as data loss on clear-all logout', async () => {
    const harness = createHarness({
      readWorkingTree: vi.fn(async (repositoryId: string, currentNotes: DocumentRecord[]) => buildWorkingTree([], currentNotes.filter(current => current.repositoryId === repositoryId).map(current => ({
        id: current.id, path: current.path!, kind: 'note' as const,
        syncState: current.syncState, baseSha: current.baseSha,
      })))),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, { notes: [demoNote], unsavedNoteIds: [] });

    await harness.controller.logout('all');

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.message).toBe('Завершити сеанс і очистити всі локальні дані GitNotes?');
    expect(confirmation.details).not.toContain('Демонстраційна вкладка');
  });

  it('calls unchanged local content browser data, not unsaved work, on clear-all logout', async () => {
    const harness = createHarness({
      readWorkingTree: vi.fn(async (repositoryId: string) => repositoryId === 'local-workspace'
        ? [{ id: 'added:note-1', kind: 'added', documentId: 'note-1', documentKind: 'note', path: 'local-plan.md' } satisfies WorkingTreeChange]
        : []),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    }, { notes: [autosavedLocalNote], unsavedNoteIds: [] });

    await harness.controller.logout('all');

    const confirmation = vi.mocked(harness.dependencies.requestConfirmation).mock.calls[0][0];
    expect(confirmation.message).toContain('локальні дані цього браузера');
    expect(confirmation.message).not.toContain('незбережен');
    expect(confirmation.details).toContain('Локальні дані цього браузера, які буде очищено:');
    expect(confirmation.details).toContain('«Локальний план» — local-plan.md');
    expect(confirmation.details).not.toContain('Незбережені локальні правки:');
  });
});
