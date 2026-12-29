import { describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import {
  createWorkspaceTreeOperationsController,
  type WorkspaceTreeOperationsContext,
  type WorkspaceTreeOperationsDependencies,
} from './workspace-tree-operations-controller';

const note: DocumentRecord = {
  id: 'note-1', repositoryId: 'repo-1', title: 'Note', content: 'text',
  path: 'Folder/Note.md', syncState: 'local', createdAt: 1, updatedAt: 1,
};
const binary: BinaryDocumentRecord = {
  id: 'binary-1', repositoryId: 'repo-1', title: 'Sheet.xlsx', path: 'Folder/Sheet.xlsx',
  content: new Blob(['data']), mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  size: 4, syncState: 'local', createdAt: 1, updatedAt: 1,
};
const folder: WorkspaceFileNode = {
  id: 'folder-1', repositoryId: 'repo-1', path: 'Folder', parentPath: '', name: 'Folder',
  kind: 'folder', createdAt: 1, updatedAt: 1,
};
const noteNode: WorkspaceFileNode = {
  id: 'node-note', repositoryId: 'repo-1', path: 'Folder/Note.md', parentPath: 'Folder',
  name: 'Note.md', kind: 'file', documentId: note.id, createdAt: 1, updatedAt: 1,
};
const binaryNode: WorkspaceFileNode = {
  id: 'node-binary', repositoryId: 'repo-1', path: 'Folder/Sheet.xlsx', parentPath: 'Folder',
  name: 'Sheet.xlsx', kind: 'file', documentId: binary.id, createdAt: 1, updatedAt: 1,
};
const workspace: WorkspaceSnapshot = {
  repositories: [{ id: 'repo-1', owner: 'owner', name: 'repo', defaultBranch: 'main' }],
  tabs: [
    { id: 'note:note-1', repositoryId: 'repo-1', branch: 'main', documentType: 'note', documentId: note.id, title: 'Note', openedAt: 1 },
    { id: 'binary:binary-1', repositoryId: 'repo-1', branch: 'main', documentType: 'binary', documentId: binary.id, title: 'Sheet.xlsx', openedAt: 1 },
  ],
  activeRepositoryId: 'repo-1',
  activeTabId: 'note:note-1',
};

function createHarness(overrides: Partial<WorkspaceTreeOperationsDependencies> = {}) {
  const context: WorkspaceTreeOperationsContext = {
    activeRepositoryId: 'repo-1',
    fileNodes: [folder, noteNode, binaryNode],
    notes: [note],
    binaryDocuments: { [binary.id]: binary },
    binaryUiState: { [binary.id]: { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 } },
    dirtyNoteIds: new Set<string>(),
    dirtyTitleNoteIds: new Set<string>(),
    saveState: 'saved',
    workspace,
    attachmentsNoteId: note.id,
    selectedFolderPath: 'Folder',
  };
  const dependencies: WorkspaceTreeOperationsDependencies = {
    getContext: vi.fn(() => context),
    requestCreate: vi.fn().mockResolvedValue('Renamed'),
    requestRename: vi.fn().mockResolvedValue({
      name: 'Renamed.md', extensionChanged: false, removedTypedSuffix: false,
      typedSuffixKeptInBaseName: null, advanced: false,
    }),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    invalidatePendingSave: vi.fn(),
    createFolder: vi.fn().mockResolvedValue({ ...folder, path: 'Folder/Renamed', parentPath: 'Folder', name: 'Renamed' }),
    rename: vi.fn().mockResolvedValue({ updatedNotePaths: ['Folder/Renamed.md'] }),
    move: vi.fn().mockResolvedValue({ updatedNotePaths: [] }),
    remove: vi.fn().mockResolvedValue(undefined),
    prepareRemoteMarkdownLinkRewrite: vi.fn().mockResolvedValue(null),
    setLinkRewriteProgress: vi.fn(),
    setStorageNotice: vi.fn(),
    readNotes: vi.fn().mockResolvedValue([{ ...note, path: 'Folder/Renamed.md', title: 'Renamed' }]),
    commands: { closeTab: vi.fn(), updateTab: vi.fn(), getSnapshot: vi.fn(() => workspace) },
    deleteEditorState: vi.fn(),
    deleteScrollPosition: vi.fn(),
    persistWorkspace: vi.fn(),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    setNotes: vi.fn(),
    setBinaryDocuments: vi.fn(),
    setBinaryUiState: vi.fn(),
    setAttachmentsNoteId: vi.fn(),
    setSelectedFolderPath: vi.fn(),
    setStorageError: vi.fn(),
    ...overrides,
  };
  return { controller: createWorkspaceTreeOperationsController(dependencies), dependencies, context };
}

describe('workspace tree operations controller', () => {
  it('creates a folder in the selected directory and refreshes the tree', async () => {
    const harness = createHarness();
    await harness.controller.createFolder();

    expect(harness.dependencies.requestCreate).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Створити папку',
      label: 'Назва папки',
      targetFolder: 'Folder',
      extension: null,
      siblingNames: expect.arrayContaining(['Note.md']),
    }));
    expect(harness.dependencies.createFolder).toHaveBeenCalledWith('repo-1', 'Folder', 'Renamed', { preserveEmpty: true });
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledOnce();
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(null);
  });

  it('renames a Markdown note, preserving its extension and refreshing related document state', async () => {
    const harness = createHarness();
    await harness.controller.renameTreeNode(noteNode);

    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.dependencies.rename).toHaveBeenCalledWith('repo-1', 'Folder/Note.md', 'Renamed.md');
    expect(harness.dependencies.readNotes).toHaveBeenCalledWith(['Folder/Renamed.md']);
    const setNotesUpdater = vi.mocked(harness.dependencies.setNotes).mock.calls[0][0];
    expect(typeof setNotesUpdater).toBe('function');
    expect((setNotesUpdater as (notes: DocumentRecord[]) => DocumentRecord[])([note]))
      .toEqual([{ ...note, path: 'Folder/Renamed.md', title: 'Renamed' }]);
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledOnce();
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(null);
  });


  it('keeps content typed during a header rename instead of reverting to storage', async () => {
    const onNotesRefreshed = vi.fn();
    const harness = createHarness({
      onNotesRefreshed,
      // Storage still holds the pre-edit content; readNotes returns every
      // note, including unrelated ones that must not replace memory state.
      readNotes: vi.fn().mockResolvedValue([
        { ...note, path: 'Folder/Renamed.md', title: 'Renamed', content: '', updatedAt: 2 },
        { ...note, id: 'other', path: 'Other.md', title: 'Other', content: 'stored' },
      ]),
    });
    harness.context.dirtyNoteIds.add(note.id);
    const error = await harness.controller.renameTreeNodeTo(noteNode, 'Renamed.md');
    expect(error).toBeNull();
    const updater = vi.mocked(harness.dependencies.setNotes).mock.calls.at(-1)![0] as
      (notes: DocumentRecord[]) => DocumentRecord[];
    const typed = { ...note, content: 'typed while renaming' };
    const other = { ...note, id: 'other', path: 'Other.md', title: 'Other', content: 'unsaved other' };
    expect(updater([typed, other])).toEqual([
      { ...typed, path: 'Folder/Renamed.md', title: 'Renamed', updatedAt: 2 },
      other,
    ]);
    expect(onNotesRefreshed).toHaveBeenCalledWith([
      expect.objectContaining({ id: note.id, updatedAt: 2 }),
    ]);
  });

  it('renames an Office file without changing its extension and updates its tab title', async () => {
    const harness = createHarness({
      requestRename: vi.fn().mockResolvedValue({
        name: 'Quarterly report.xlsx', extensionChanged: false, removedTypedSuffix: false,
        typedSuffixKeptInBaseName: null, advanced: false,
      }),
      rename: vi.fn().mockResolvedValue({ updatedNotePaths: [] }),
      readNotes: vi.fn().mockResolvedValue([]),
    });
    await harness.controller.renameTreeNode(binaryNode);

    expect(harness.dependencies.requestRename).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Перейменувати файл', originalName: 'Sheet.xlsx', nodeKind: 'file',
      siblingNames: ['Note.md'],
    }));
    expect(harness.dependencies.rename).toHaveBeenCalledWith('repo-1', 'Folder/Sheet.xlsx', 'Quarterly report.xlsx');
    expect(harness.dependencies.commands.updateTab).toHaveBeenCalledWith('binary:binary-1', { title: 'Quarterly report.xlsx' });
    const setBinaryUpdater = vi.mocked(harness.dependencies.setBinaryDocuments).mock.calls[0][0];
    expect((setBinaryUpdater as (documents: Record<string, BinaryDocumentRecord>) => Record<string, BinaryDocumentRecord>)({ [binary.id]: binary }))
      .toEqual({ [binary.id]: { ...binary, path: 'Folder/Quarterly report.xlsx', title: 'Quarterly report.xlsx' } });
  });

  it('allows dots in a folder rename and an explicit advanced extension change', async () => {
    const dottedFolder = { ...folder, path: 'Reports.2026', name: 'Reports.2026' };
    const folderHarness = createHarness({
      getContext: vi.fn(() => ({ ...createHarness().context, fileNodes: [dottedFolder] })),
      requestRename: vi.fn().mockResolvedValue({
        name: 'Reports.2027.final', extensionChanged: false, removedTypedSuffix: false,
        typedSuffixKeptInBaseName: null, advanced: false,
      }),
      rename: vi.fn().mockResolvedValue({ updatedNotePaths: [] }),
      readNotes: vi.fn().mockResolvedValue([]),
    });
    await folderHarness.controller.renameTreeNode(dottedFolder);
    expect(folderHarness.dependencies.rename).toHaveBeenCalledWith('repo-1', 'Reports.2026', 'Reports.2027.final');

    const csvNode = { ...binaryNode, id: 'node-csv', path: 'Folder/data.csv', name: 'data.csv', documentId: undefined };
    const advancedHarness = createHarness({
      requestRename: vi.fn().mockResolvedValue({
        name: 'data.tsv', extensionChanged: true, removedTypedSuffix: false,
        typedSuffixKeptInBaseName: null, advanced: true,
      }),
      rename: vi.fn().mockResolvedValue({ updatedNotePaths: [] }),
      readNotes: vi.fn().mockResolvedValue([]),
    });
    await advancedHarness.controller.renameTreeNode(csvNode);
    expect(advancedHarness.dependencies.rename).toHaveBeenCalledWith('repo-1', 'Folder/data.csv', 'data.tsv');
  });

  it('does nothing on rename cancellation or an unchanged name', async () => {
    const cancelled = createHarness({ requestRename: vi.fn().mockResolvedValue(null) });
    await cancelled.controller.renameTreeNode(binaryNode);
    expect(cancelled.dependencies.rename).not.toHaveBeenCalled();

    const unchanged = createHarness({
      requestRename: vi.fn().mockResolvedValue({
        name: 'Sheet.xlsx', extensionChanged: false, removedTypedSuffix: false,
        typedSuffixKeptInBaseName: null, advanced: false,
      }),
    });
    await unchanged.controller.renameTreeNode(binaryNode);
    expect(unchanged.dependencies.flushPendingNoteSaves).not.toHaveBeenCalled();
    expect(unchanged.dependencies.rename).not.toHaveBeenCalled();
  });

  it('rejects a sibling collision and a normal-mode extension change before link scanning', async () => {
    const collision = createHarness({
      requestRename: vi.fn().mockResolvedValue({
        name: 'Note.md', extensionChanged: true, removedTypedSuffix: false,
        typedSuffixKeptInBaseName: null, advanced: true,
      }),
    });
    await collision.controller.renameTreeNode(binaryNode);
    expect(collision.dependencies.prepareRemoteMarkdownLinkRewrite).not.toHaveBeenCalled();
    expect(collision.dependencies.rename).not.toHaveBeenCalled();
    expect(collision.dependencies.setStorageError).toHaveBeenCalledWith('У цій папці вже є елемент «Note.md». Виберіть іншу назву.');

    const unsafe = createHarness({
      requestRename: vi.fn().mockResolvedValue({
        name: 'Sheet', extensionChanged: true, removedTypedSuffix: false,
        typedSuffixKeptInBaseName: null, advanced: false,
      }),
    });
    await unsafe.controller.renameTreeNode(binaryNode);
    expect(unsafe.dependencies.rename).not.toHaveBeenCalled();
    expect(unsafe.dependencies.setStorageError).toHaveBeenCalledWith(expect.stringContaining('увімкніть «Змінити розширення»'));
  });

  it('confirms, scans and applies remote Markdown link rewrites before completing a rename', async () => {
    const rewrite = { sourcePath: 'Remote/guide.md', currentPath: 'Remote/guide.md', sha: 'remote-sha', mode: '100644' as const, size: 12, content: '[Target](../Archive/target.md)' };
    const plan = {
      candidateCount: 3,
      scan: vi.fn(async (_changes: ReadonlyMap<string, string>, onProgress: (progress: { completed: number; total: number; path: string }) => void) => {
        onProgress({ completed: 2, total: 3, path: 'Remote/guide.md' });
        return [rewrite];
      }),
      apply: vi.fn().mockResolvedValue(undefined),
    };
    const harness = createHarness({ prepareRemoteMarkdownLinkRewrite: vi.fn().mockResolvedValue(plan) });
    await harness.controller.renameTreeNode(noteNode);
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Оновити посилання в Markdown-файлах?',
      details: expect.stringContaining('3 ще не відкритих Markdown-файлів'),
      confirmLabel: 'Перемістити й оновити посилання',
    }));
    expect(plan.scan).toHaveBeenCalledWith(new Map([[noteNode.path, 'Folder/Renamed.md']]), expect.any(Function));
    expect(plan.apply).toHaveBeenCalledWith([rewrite]);
    expect(vi.mocked(harness.dependencies.rename).mock.invocationCallOrder[0]).toBeLessThan(plan.apply.mock.invocationCallOrder[0]);
    expect(harness.dependencies.setLinkRewriteProgress).toHaveBeenNthCalledWith(1, { completed: 0, total: 3, path: '' });
    expect(harness.dependencies.setLinkRewriteProgress).toHaveBeenLastCalledWith(null);
    expect(harness.dependencies.setStorageNotice).toHaveBeenCalledWith('Перевірено 3 залежних віддалених Markdown-файлів; посилання оновлено у 1 файлах.');
  });

  it('does not relocate a file when the user declines repository-wide link rewriting', async () => {
    const plan = { candidateCount: 2, scan: vi.fn(), apply: vi.fn() };
    const harness = createHarness({
      prepareRemoteMarkdownLinkRewrite: vi.fn().mockResolvedValue(plan),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await harness.controller.renameTreeNode(noteNode);
    expect(plan.scan).not.toHaveBeenCalled();
    expect(harness.dependencies.rename).not.toHaveBeenCalled();
    expect(harness.dependencies.refreshFileNodes).not.toHaveBeenCalled();
  });

  it('aborts relocation when scanning a remote Markdown file fails', async () => {
    const plan = { candidateCount: 2, scan: vi.fn().mockRejectedValue(new Error('GitHub blob unavailable')), apply: vi.fn() };
    const harness = createHarness({ prepareRemoteMarkdownLinkRewrite: vi.fn().mockResolvedValue(plan) });
    await harness.controller.renameTreeNode(noteNode);
    expect(harness.dependencies.rename).not.toHaveBeenCalled();
    expect(harness.dependencies.setLinkRewriteProgress).toHaveBeenLastCalledWith(null);
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith('GitHub blob unavailable');
  });

  it('moves a folder and updates selected-folder paths through the path-change map', async () => {
    const harness = createHarness();
    await harness.controller.moveTreeNode(folder, 'Archive');

    expect(harness.dependencies.move).toHaveBeenCalledWith('repo-1', 'Folder', 'Archive');
    expect(harness.dependencies.commands.updateTab).toHaveBeenCalledWith('binary:binary-1', { title: 'Sheet.xlsx' });
    expect(harness.dependencies.setSelectedFolderPath).toHaveBeenCalledWith(expect.any(Function));
    const update = vi.mocked(harness.dependencies.setSelectedFolderPath).mock.calls[0][0];
    expect(typeof update).toBe('function');
    expect((update as (value: string) => string)('Folder')).toBe('Archive/Folder');
    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledOnce();
  });

  it('requires confirmation and cleans up all descendants when deleting a folder', async () => {
    const harness = createHarness();
    harness.context.dirtyNoteIds.add(note.id);
    await harness.controller.deleteTreeNode(folder);

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Видалити папку та весь її вміст?',
      details: expect.stringContaining('Незбережені зміни буде втрачено.'),
    }));
    expect(harness.dependencies.invalidatePendingSave).toHaveBeenCalledOnce();
    expect(harness.dependencies.remove).toHaveBeenCalledWith('repo-1', 'Folder');
    expect(harness.context.dirtyNoteIds.has(note.id)).toBe(false);
    expect(harness.dependencies.deleteEditorState).toHaveBeenCalledWith(note.id);
    expect(harness.dependencies.deleteScrollPosition).toHaveBeenCalledWith(note.id);
    expect(harness.dependencies.commands.closeTab).toHaveBeenCalledWith('note:note-1');
    expect(harness.dependencies.commands.closeTab).toHaveBeenCalledWith('binary:binary-1');
    expect(harness.dependencies.setAttachmentsNoteId).toHaveBeenCalledWith(null);
    expect(harness.dependencies.setNotes).toHaveBeenCalledWith(expect.any(Function));
    expect(harness.dependencies.setBinaryDocuments).toHaveBeenCalledWith(expect.any(Function));
    expect(harness.dependencies.setBinaryUiState).toHaveBeenCalledWith(expect.any(Function));
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledOnce();
  });

  it('offers undo after deletion and restores snapshot and state', async () => {
    const snapshot = { path: 'Folder', attachments: [{ name: 'photo.png' }] };
    let undo: (() => Promise<void>) | null = null;
    const harness = createHarness({
      captureDeletionSnapshot: vi.fn().mockResolvedValue(snapshot),
      restoreDeletionSnapshot: vi.fn().mockResolvedValue(undefined),
      showUndoNotice: vi.fn((_message: string, action: () => Promise<void>) => { undo = action; }),
    });
    await harness.controller.deleteTreeNode(folder);
    expect(harness.dependencies.captureDeletionSnapshot).toHaveBeenCalledWith('repo-1', 'Folder');
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      message: '«Folder»',
      details: expect.stringContaining('Вкладення нотаток (1):\n• photo.png'),
    }));
    expect(harness.dependencies.showUndoNotice).toHaveBeenCalledWith('Видалено «Folder»', expect.any(Function), 'repo-1', ['Folder']);
    await undo!();
    expect(harness.dependencies.restoreDeletionSnapshot).toHaveBeenCalledWith(snapshot);
    const setNotesUpdater = vi.mocked(harness.dependencies.setNotes).mock.calls.at(-1)![0];
    expect((setNotesUpdater as (notes: DocumentRecord[]) => DocumentRecord[])([])).toEqual([note]);
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledTimes(2);
  });

  it('does not delete while a save is active and respects confirmation cancellation', async () => {
    const savingContext = createHarness().context;
    const saving = createHarness({
      getContext: vi.fn(() => ({ ...savingContext, saveState: 'saving' as const })),
    });
    await saving.controller.deleteTreeNode(folder);
    expect(saving.dependencies.requestConfirmation).not.toHaveBeenCalled();
    expect(saving.dependencies.remove).not.toHaveBeenCalled();
    expect(saving.dependencies.setStorageError).toHaveBeenCalledWith('Дочекайтеся завершення поточного збереження перед видаленням.');

    const cancelled = createHarness({ requestConfirmation: vi.fn().mockResolvedValue(false) });
    await cancelled.controller.deleteTreeNode(folder);
    expect(cancelled.dependencies.remove).not.toHaveBeenCalled();
    expect(cancelled.dependencies.invalidatePendingSave).not.toHaveBeenCalled();
  });
  it('preflights bulk move collisions and normalizes folder descendants', async () => {
    const archive = { ...folder, id: 'archive', path: 'Archive', name: 'Archive' };
    const collision = { ...folder, id: 'collision', path: 'Archive/Folder', parentPath: 'Archive' };
    const base = createHarness().context;
    const harness = createHarness({ getContext: vi.fn(() => ({ ...base, fileNodes: [folder, noteNode, archive, collision] })) });
    await harness.controller.moveTreeNodes([folder, noteNode], 'Archive');
    expect(harness.dependencies.move).not.toHaveBeenCalled();
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(expect.stringContaining('Жоден елемент не переміщено'));
  });

  it('bulk deletes normalized roots and undo restores every snapshot', async () => {
    const other = { ...binaryNode, id: 'other', path: 'Other.xlsx', parentPath: '', name: 'Other.xlsx' };
    const base = createHarness().context;
    let undo: (() => Promise<void>) | null = null;
    const harness = createHarness({
      getContext: vi.fn(() => ({ ...base, fileNodes: [folder, noteNode, binaryNode, other] })),
      captureDeletionSnapshot: vi.fn(async (_repo: string, path: string) => ({ path })),
      restoreDeletionSnapshot: vi.fn().mockResolvedValue(undefined),
      showUndoNotice: vi.fn((_message: string, action: () => Promise<void>) => { undo = action; }),
    });
    await harness.controller.deleteTreeNodes([folder, noteNode, other]);
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Видалити вибрані елементи (2)?',
      details: expect.stringContaining('• Folder'),
    }));
    expect(harness.dependencies.remove).toHaveBeenCalledTimes(2);
    await undo!();
    expect(harness.dependencies.restoreDeletionSnapshot).toHaveBeenCalledTimes(2);
  });

  it('offers undo for a single drag/menu move', async () => {
    let undo: (() => Promise<void>) | null = null;
    const harness = createHarness({
      showUndoNotice: vi.fn((_message: string, action: () => Promise<void>) => { undo = action; }),
    });
    await harness.controller.moveTreeNode(folder, 'Archive');
    expect(harness.dependencies.showUndoNotice).toHaveBeenCalledWith(
      'Переміщено «Folder» → «Archive/Folder»', expect.any(Function), 'repo-1', ['Folder', 'Archive/Folder'],
    );
    harness.context.fileNodes = harness.context.fileNodes.map(node => node.path === 'Folder'
      ? { ...node, path: 'Archive/Folder', parentPath: 'Archive' }
      : node);
    await undo!();
    expect(harness.dependencies.move).toHaveBeenLastCalledWith('repo-1', 'Archive/Folder', '');
  });


  it('offers undo for rename and refuses when the original path was reused', async () => {
    let undo: (() => Promise<void>) | null = null;
    const harness = createHarness({
      showUndoNotice: vi.fn((_message: string, action: () => Promise<void>) => { undo = action; }),
    });
    await harness.controller.renameTreeNode(noteNode);
    expect(harness.dependencies.showUndoNotice).toHaveBeenCalledWith(
      'Перейменовано «Folder/Note.md» → «Folder/Renamed.md»', expect.any(Function), 'repo-1', ['Folder/Note.md', 'Folder/Renamed.md'],
    );
    harness.context.fileNodes = [
      folder,
      { ...noteNode, path: 'Folder/Renamed.md', name: 'Renamed.md' },
      { ...binaryNode, id: 'reuse', path: 'Folder/Note.md', name: 'Note.md', documentId: undefined },
    ];
    await expect(undo!()).rejects.toThrow('уже зайнято');
    expect(harness.dependencies.rename).toHaveBeenCalledTimes(1);
    harness.context.fileNodes = harness.context.fileNodes.filter(node => node.id !== 'reuse');
    await undo!();
    expect(harness.dependencies.rename).toHaveBeenLastCalledWith('repo-1', 'Folder/Renamed.md', 'Note.md');
  });

});
