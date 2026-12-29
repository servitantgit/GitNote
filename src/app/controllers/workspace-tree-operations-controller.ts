import type { SetStateAction } from 'react';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import { workspaceTabDocumentId } from '../../core/domain/workspace';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteMarkdownLinkRewrite, RemoteMarkdownLinkRewriteProgress } from '../services/scan-remote-markdown-link-rewrites';
import { noteTitleFromPath, splitWorkspaceRenameName, type WorkspaceRenameResult } from '../../core/domain/workspace-rename';
import { classifySensitiveWorkspacePath } from '../../core/domain/sensitive-path';
import {
  findWorkspaceNameCollision,
  parentWorkspacePath,
  workspaceNameCollisionKey,
  validateWorkspaceName,
  workspacePathName,
  type WorkspaceFileNode,
  type WorkspaceRelocationResult,
} from '../../core/domain/workspace-file-system';

type BinaryUiState = {
  dirty: boolean;
  saveState: 'loading' | 'saved' | 'pending' | 'saving' | 'error';
  printRequest: number;
  downloadRequest: number;
};

export interface WorkspaceTreeOperationsContext {
  activeRepositoryId: string;
  fileNodes: WorkspaceFileNode[];
  notes: DocumentRecord[];
  binaryDocuments: Record<string, BinaryDocumentRecord>;
  binaryUiState: Record<string, BinaryUiState>;
  dirtyNoteIds: Set<string>;
  dirtyTitleNoteIds: Set<string>;
  saveState: BinaryUiState['saveState'];
  workspace: WorkspaceSnapshot | null;
  attachmentsNoteId: string | null;
  selectedFolderPath: string;
}

export interface WorkspaceTreeCommands {
  closeTab(tabId: string): void;
  updateTab(tabId: string, updates: { title: string }): void;
  getSnapshot(): WorkspaceSnapshot;
}

export interface PreparedRemoteMarkdownLinkRewrite {
  candidateCount: number;
  indexBuildRequired?: boolean;
  scan(pathChanges: ReadonlyMap<string, string>, onProgress: (progress: RemoteMarkdownLinkRewriteProgress) => void): Promise<RemoteMarkdownLinkRewrite[]>;
  apply(rewrites: RemoteMarkdownLinkRewrite[]): Promise<void>;
}

export interface WorkspaceTreeOperationsDependencies {
  localRepositoryId?: string;
  getContext(): WorkspaceTreeOperationsContext;
  requestCreate(options: import('../../modules/workspace/WorkspaceActionDialog').WorkspaceCreateDialogOptions): Promise<string | null>;
  requestRename(options: {
    title: string;
    originalName: string;
    nodeKind: WorkspaceFileNode['kind'];
    siblingNames: readonly string[];
    preserveExtensionReason?: string;
    confirmLabel: string;
  }): Promise<(WorkspaceRenameResult & { advanced: boolean }) | null>;
  requestConfirmation(options: {
    title: string;
    message: string;
    details: string;
    confirmLabel: string;
    danger: boolean;
    warning?: boolean;
  }): Promise<boolean>;
  flushPendingNoteSaves(): Promise<void>;
  invalidatePendingSave(): void;
  createFolder(repositoryId: string, parentPath: string, name: string, options?: { preserveEmpty?: boolean }): Promise<WorkspaceFileNode>;
  rename(repositoryId: string, path: string, name: string): Promise<WorkspaceRelocationResult | void>;
  move(repositoryId: string, path: string, targetParentPath: string): Promise<WorkspaceRelocationResult | void>;
  remove(repositoryId: string, path: string): Promise<void>;
  captureDeletionSnapshot?(repositoryId: string, path: string): Promise<unknown>;
  restoreDeletionSnapshot?(snapshot: unknown): Promise<void>;
  restoreDeletionSnapshots?(snapshots: unknown[]): Promise<void>;
  showUndoNotice?(message: string, undo: () => Promise<void>, workspaceId?: string, paths?: string[]): void;
  prepareRemoteMarkdownLinkRewrite(repositoryId: string, pathChanges: ReadonlyMap<string, string>): Promise<PreparedRemoteMarkdownLinkRewrite | null>;
  setLinkRewriteProgress(progress: RemoteMarkdownLinkRewriteProgress | null): void;
  setStorageNotice(value: string | null): void;
  readNotes(paths?: string[]): Promise<DocumentRecord[]>;
  /** Relocation bumped storage versions; CAS bookkeeping must follow or the next autosave looks stale. */
  onNotesRefreshed?(notes: DocumentRecord[]): void;
  /** Autosave must not write while relocation bumps storage versions, or CAS sees a false stale window. */
  onRelocationChange?(active: boolean): void;
  readBinaryDocument?(id: string): Promise<BinaryDocumentRecord>;
  commands: WorkspaceTreeCommands;
  deleteEditorState(documentId: string): void;
  deleteScrollPosition(documentId: string): void;
  persistWorkspace(): void;
  refreshFileNodes(): Promise<void>;
  setNotes(updater: SetStateAction<DocumentRecord[]>): void;
  setBinaryDocuments(updater: SetStateAction<Record<string, BinaryDocumentRecord>>): void;
  setBinaryUiState(updater: SetStateAction<Record<string, BinaryUiState>>): void;
  setAttachmentsNoteId(value: string | null): void;
  setSelectedFolderPath(updater: SetStateAction<string>): void;
  setStorageError(value: string | null): void;
}

function isPathWithin(path: string, parentPath: string): boolean {
  return path === parentPath || path.startsWith(parentPath + '/');
}

export function normalizeSelectionRoots(nodes: WorkspaceFileNode[]): WorkspaceFileNode[] {
  const sorted = [...nodes].sort((a, b) => a.path.localeCompare(b.path));
  return sorted.filter(node => !sorted.some(other => other !== node && other.kind === 'folder' && node.path.startsWith(other.path + '/')));
}

function buildPathChanges(nodes: WorkspaceFileNode[], previousPath: string, nextPath: string): Map<string, string> {
  return new Map(nodes
    .filter(node => isPathWithin(node.path, previousPath))
    .map(node => [node.path, nextPath + node.path.slice(previousPath.length)]));
}

/** Coordinates file-tree mutations and their application-level document/tab consequences. */
export function createWorkspaceTreeOperationsController(dependencies: WorkspaceTreeOperationsDependencies) {
  const withRelocation = async <T,>(operation: () => Promise<T>): Promise<T> => {
    dependencies.onRelocationChange?.(true);
    try { return await operation(); }
    finally { dependencies.onRelocationChange?.(false); }
  };
  const refreshAfterRelocation = async (
    pathChanges: Map<string, string>,
    updatedNotePaths: string[],
  ): Promise<void> => {
    const context = dependencies.getContext();
    // Relocation bumps updatedAt in storage; refresh every moved note, not
    // only link-rewritten ones, or the next edit looks like a stale window.
    const movedNotePaths = context.notes.flatMap(note => {
      const nextPath = note.path ? pathChanges.get(note.path) : undefined;
      return nextPath ? [nextPath] : [];
    });
    const paths = [...new Set([...updatedNotePaths, ...movedNotePaths])];
    const pathSet = new Set(paths);
    // readNotes may return every note; only relocated/link-rewritten paths
    // may replace in-memory state, or edits typed during the rename (the
    // header rename is not modal) would be silently reverted.
    const refreshedNotes = (paths.length ? await dependencies.readNotes(paths) : [])
      .filter(note => note.path && pathSet.has(note.path));
    dependencies.onNotesRefreshed?.(refreshedNotes);
    const refreshedByPath = new Map(refreshedNotes.flatMap(note =>
      note.path ? [[note.path, note] as const] : [],
    ));
    dependencies.setNotes(current => {
      const dirtyNoteIds = dependencies.getContext().dirtyNoteIds;
      const moved = current.map(note => {
        const nextPath = note.path ? pathChanges.get(note.path) : undefined;
        return nextPath ? { ...note, path: nextPath } : note;
      });
      const merged = moved.map(note => {
        const refreshed = refreshedByPath.get(note.path ?? '');
        if (!refreshed) return note;
        // Keep unsaved content typed while relocation was in flight; take
        // path/title/version/sync state from storage so CAS stays honest.
        return dirtyNoteIds.has(note.id) && note.content !== refreshed.content
          ? { ...refreshed, content: note.content }
          : refreshed;
      });
      const knownIds = new Set(merged.map(note => note.id));
      return [...merged, ...refreshedNotes.filter(note => !knownIds.has(note.id))];
    });
    for (const note of context.notes) {
      const nextPath = note.path ? pathChanges.get(note.path) : undefined;
      if (nextPath && context.workspace?.tabs.some(tab => tab.id === `note:${note.id}`)) {
        dependencies.commands.updateTab(`note:${note.id}`, { title: noteTitleFromPath(nextPath) });
      }
    }
    for (const document of Object.values(context.binaryDocuments)) {
      const nextPath = document.path ? pathChanges.get(document.path) : undefined;
      if (nextPath && context.workspace?.tabs.some(tab => tab.id === `binary:${document.id}`)) {
        dependencies.commands.updateTab(`binary:${document.id}`, { title: workspacePathName(nextPath) });
      }
    }
    const movedBinary = Object.values(context.binaryDocuments).filter(document =>
      document.path && pathChanges.has(document.path));
    const refreshedBinary = dependencies.readBinaryDocument
      ? await Promise.all(movedBinary.map(document =>
        dependencies.readBinaryDocument!(document.id).catch(() => null)))
      : [];
    const refreshedById = new Map(refreshedBinary.flatMap(document =>
      document ? [[document.id, document] as const] : []));
    dependencies.setBinaryDocuments(current => Object.fromEntries(Object.entries(current).map(([id, document]) => {
      const refreshed = refreshedById.get(id);
      if (refreshed) {
        const dirty = dependencies.getContext().binaryUiState[id]?.dirty;
        return [id, dirty && document.content !== refreshed.content
          ? { ...refreshed, content: document.content, size: document.size, mediaType: document.mediaType }
          : refreshed];
      }
      const nextPath = document.path ? pathChanges.get(document.path) : undefined;
      return nextPath
        ? [id, { ...document, path: nextPath, title: workspacePathName(nextPath) }]
        : [id, document];
    })));
    dependencies.setSelectedFolderPath(current => pathChanges.get(current) ?? current);
    await dependencies.refreshFileNodes();
    dependencies.persistWorkspace();
  };

  const prepareLinkRewrites = async (
    repositoryId: string,
    pathChanges: Map<string, string>,
  ): Promise<{ plan: PreparedRemoteMarkdownLinkRewrite; rewrites: RemoteMarkdownLinkRewrite[] } | null> => {
    if (pathChanges.size === 0) return { plan: { candidateCount: 0, scan: async () => [], apply: async () => undefined }, rewrites: [] };
    const plan = await dependencies.prepareRemoteMarkdownLinkRewrite(repositoryId, pathChanges);
    if (!plan || plan.candidateCount === 0) {
      return plan ? { plan, rewrites: [] } : {
        plan: { candidateCount: 0, scan: async () => [], apply: async () => undefined },
        rewrites: [],
      };
    }
    const confirmed = await dependencies.requestConfirmation({
      title: 'Оновити посилання в Markdown-файлах?',
      message: 'GitNote перевірить лише Markdown-файли, які можуть посилатися на переміщені шляхи.',
      details: plan.indexBuildRequired
        ? `Індекс цієї гілки ще не побудовано. Перший раз GitNote прочитає до ${plan.candidateCount} ще не відкритих Markdown-файлів для індексу; надалі завантажуватимуться лише залежні документи.`
        : `За індексом залежностей знайдено ${plan.candidateCount} ще не відкритих Markdown-файлів-кандидатів. GitHub завантажить лише їхній текст; локально збережуться тільки файли зі зміненими посиланнями.`,
      confirmLabel: 'Перемістити й оновити посилання',
      danger: false,
    });
    if (!confirmed) return null;
    dependencies.setLinkRewriteProgress({ completed: 0, total: plan.candidateCount, path: '' });
    try {
      const rewrites = await plan.scan(pathChanges, progress => dependencies.setLinkRewriteProgress(progress));
      return { plan, rewrites };
    } finally {
      dependencies.setLinkRewriteProgress(null);
    }
  };

  const finishRelocation = async (
    pathChanges: Map<string, string>,
    prepared: { plan: PreparedRemoteMarkdownLinkRewrite; rewrites: RemoteMarkdownLinkRewrite[] },
    updatedNotePaths: string[],
  ): Promise<void> => {
    if (prepared.rewrites.length || prepared.plan.candidateCount > 0) {
      await prepared.plan.apply(prepared.rewrites);
    }
    await refreshAfterRelocation(
      pathChanges,
      [...updatedNotePaths, ...prepared.rewrites.map(rewrite => rewrite.currentPath)],
    );
    if (prepared.plan.candidateCount > 0) {
      dependencies.setStorageNotice(`Перевірено ${prepared.plan.candidateCount} залежних віддалених Markdown-файлів; посилання оновлено у ${prepared.rewrites.length} файлах.`);
    } else dependencies.setStorageNotice(null);
  };

  const assertRelocationUndoAvailable = (
    repositoryId: string,
    currentRoots: string[],
    originalRoots: string[],
  ): void => {
    const context = dependencies.getContext();
    if (context.activeRepositoryId !== repositoryId) {
      throw new Error('Скасування доступне лише в тому робочому просторі, де виконано дію.');
    }
    for (const currentPath of currentRoots) {
      if (!context.fileNodes.some(node => node.path === currentPath)) {
        throw new Error(`Не вдалося скасувати: «${currentPath}» уже немає на новому місці. Нічого не перезаписано.`);
      }
    }
    for (const originalPath of originalRoots) {
      const parentPath = parentWorkspacePath(originalPath);
      const collision = findWorkspaceNameCollision(
        workspacePathName(originalPath),
        context.fileNodes
          .filter(node => node.parentPath === parentPath && !currentRoots.includes(node.path))
          .map(node => node.name),
      );
      if (collision) {
        throw new Error(`Не вдалося скасувати: початковий шлях «${originalPath}» уже зайнято. Нічого не перезаписано.`);
      }
    }
  };

  const attachmentDetails = (snapshots: unknown[]): string[] => {
    const attachments = snapshots.flatMap(snapshot => {
      const value = snapshot as { attachments?: Array<{ name?: string }> } | null;
      return value?.attachments ?? [];
    });
    if (attachments.length === 0) return [];
    const shown = attachments.slice(0, 20).map(item => `• ${item.name ?? 'вкладення'}`);
    if (attachments.length > shown.length) shown.push(`…і ще ${attachments.length - shown.length}`);
    return [`Вкладення нотаток (${attachments.length}):`, ...shown];
  };

  const confirmNewlySensitive = async (
    pathChanges: Map<string, string>,
  ): Promise<{ allowed: boolean; newlySensitive: string[] }> => {
    const newlySensitive = [...pathChanges.entries()]
      .filter(([previous, next]) => classifySensitiveWorkspacePath(next)
        && !classifySensitiveWorkspacePath(previous))
      .map(([, next]) => next);
    if (newlySensitive.length === 0) return { allowed: true, newlySensitive };
    const context = dependencies.getContext();
    if (context.activeRepositoryId === (dependencies.localRepositoryId ?? 'local-workspace')) {
      return { allowed: true, newlySensitive };
    }
    const allowed = await dependencies.requestConfirmation({
      title: 'Схоже на секрети',
      message: 'Після цієї дії ці шляхи виглядатимуть як секрети. Якщо зберегти їх на GitHub, вміст потрапить в історію комітів; перед комітом GitNotes попередить ще раз.',
      details: newlySensitive.map(path => `• ${path}`).join('\n'),
      confirmLabel: 'Продовжити',
      danger: false,
      warning: true,
    });
    return { allowed, newlySensitive };
  };

  const noticeNewlySensitiveLocal = (newlySensitive: string[]): void => {
    if (newlySensitive.length === 0) return;
    const context = dependencies.getContext();
    if (context.activeRepositoryId !== (dependencies.localRepositoryId ?? 'local-workspace')) return;
    dependencies.setStorageNotice(
      `Схоже на секрети: ${newlySensitive.join(', ')}. Вони лише в цьому браузері й на GitHub не надсилаються.`,
    );
  };

  const createFolder = async (): Promise<void> => {
    const context = dependencies.getContext();
    const name = await dependencies.requestCreate({
      title: 'Створити папку',
      label: 'Назва папки',
      initialValue: '',
      placeholder: 'Наприклад, Рахунки',
      targetFolder: context.selectedFolderPath,
      details: context.activeRepositoryId === (dependencies.localRepositoryId ?? 'local-workspace')
        ? 'Порожня папка зберігається локально в цьому браузері.'
        : 'Git не зберігає порожні папки, тому GitNotes додасть службовий файл .gitkeep. Він з’явиться у вкладці Git і збереже папку на GitHub після коміту.',
      extension: null,
      siblingNames: context.fileNodes
        .filter(node => node.parentPath === context.selectedFolderPath)
        .map(node => node.name),
      confirmLabel: 'Створити',
    });
    if (name === null) return;
    try {
      const folderPath = context.selectedFolderPath ? `${context.selectedFolderPath}/${name}` : name;
      const sensitive = await confirmNewlySensitive(new Map([['', folderPath]]));
      if (!sensitive.allowed) return;
      await dependencies.createFolder(context.activeRepositoryId, context.selectedFolderPath, name, {
        preserveEmpty: context.activeRepositoryId !== (dependencies.localRepositoryId ?? 'local-workspace'),
      });
      await dependencies.refreshFileNodes();
      noticeNewlySensitiveLocal(sensitive.newlySensitive);
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося створити папку.');
    }
  };

  const renameTreeNode = async (node: WorkspaceFileNode): Promise<void> => {
    const contextBeforePrompt = dependencies.getContext();
    const isMarkdownNote = Boolean(node.documentId && contextBeforePrompt.notes.some(note => note.id === node.documentId));
    const originalParts = splitWorkspaceRenameName(node.name, node.kind);
    const entered = await dependencies.requestRename({
      title: node.kind === 'folder' ? 'Перейменувати папку' : 'Перейменувати файл',
      originalName: node.name,
      nodeKind: node.kind,
      siblingNames: contextBeforePrompt.fileNodes
        .filter(item => item.parentPath === node.parentPath && item.path !== node.path)
        .map(item => item.name),
      preserveExtensionReason: isMarkdownNote
        ? `Розширення нотатки ${originalParts.suffix || '.md'} збережеться.`
        : undefined,
      confirmLabel: 'Зберегти',
    });
    if (entered === null) return;
    try {
      await performRename(node, entered.name, entered.advanced, isMarkdownNote);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося перейменувати елемент.');
    }
  };

  /**
   * Header title rename: same machinery as tree rename, but the error is
   * returned for inline display instead of the global storage banner.
   * Returns null on success (including an unchanged name).
   */
  const renameTreeNodeTo = async (node: WorkspaceFileNode, enteredName: string): Promise<string | null> => {
    const context = dependencies.getContext();
    const isMarkdownNote = Boolean(node.documentId && context.notes.some(note => note.id === node.documentId));
    try {
      const completed = await performRename(node, enteredName, false, isMarkdownNote);
      return completed ? null : 'Перейменування скасовано.';
    } catch (error) {
      return error instanceof Error ? error.message : 'Не вдалося перейменувати елемент.';
    }
  };

  const performRename = (
    node: WorkspaceFileNode,
    enteredName: string,
    advanced: boolean,
    isMarkdownNote: boolean,
  ): Promise<boolean> => withRelocation(async () => {
    const originalParts = splitWorkspaceRenameName(node.name, node.kind);
    {
      let name = validateWorkspaceName(enteredName);
      const context = dependencies.getContext();
      if (!advanced && node.kind === 'file') {
        const nextParts = splitWorkspaceRenameName(name, node.kind);
        if (originalParts.wholeNameProtected && name !== node.name) {
          throw new Error('Ця назва сама визначає тип файла. Щоб змінити її, увімкніть «Змінити розширення».');
        }
        if (nextParts.suffix.toLowerCase() !== originalParts.suffix.toLowerCase()) {
          throw new Error('Розширення не змінюється у звичайному перейменуванні. Щоб змінити тип файла, увімкніть «Змінити розширення».');
        }
      }
      if (isMarkdownNote) {
        const nextParts = splitWorkspaceRenameName(name, node.kind);
        if (!nextParts.suffix) name += '.md';
        else if (nextParts.suffix.toLowerCase() !== (originalParts.suffix || '.md').toLowerCase()) {
          throw new Error(`Файл нотатки має залишатися у форматі ${originalParts.suffix || '.md'}.`);
        }
      }
      const collision = name !== node.name
        ? findWorkspaceNameCollision(
          name,
          context.fileNodes
            .filter(item => item.parentPath === node.parentPath && item.path !== node.path)
            .map(item => item.name),
        )
        : null;
      if (collision) {
        throw new Error(collision === name
          ? `У цій папці вже є елемент «${name}». Виберіть іншу назву.`
          : `У цій папці вже є «${collision}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`);
      }
      const parentPath = parentWorkspacePath(node.path);
      const nextPath = parentPath ? `${parentPath}/${name}` : name;
      if (nextPath === node.path) return true;
      const pathChanges = buildPathChanges(context.fileNodes, node.path, nextPath);
      const sensitive = await confirmNewlySensitive(pathChanges);
      if (!sensitive.allowed) return false;
      await dependencies.flushPendingNoteSaves();
      dependencies.setStorageNotice(null);
      const prepared = await prepareLinkRewrites(context.activeRepositoryId, pathChanges);
      if (!prepared) return false;
      const relocation = await dependencies.rename(context.activeRepositoryId, node.path, name);
      const updatedNotePaths = relocation?.updatedNotePaths ?? [];
      try {
        await finishRelocation(pathChanges, prepared, updatedNotePaths);
      } catch (error) {
        await refreshAfterRelocation(pathChanges, [...updatedNotePaths, ...prepared.rewrites.map(rewrite => rewrite.currentPath)]).catch(() => undefined);
        throw new Error(`Елемент переміщено, але оновлення посилань не завершено: ${error instanceof Error ? error.message : 'невідома помилка'}`);
      }
      noticeNewlySensitiveLocal(sensitive.newlySensitive);
      dependencies.setStorageError(null);
      dependencies.showUndoNotice?.(
        `Перейменовано «${node.path}» → «${nextPath}»`,
        () => withRelocation(async () => {
          assertRelocationUndoAvailable(context.activeRepositoryId, [nextPath], [node.path]);
          const inverse = new Map([...pathChanges.entries()].map(([from, to]) => [to, from]));
          const undoPrepared = await prepareLinkRewrites(context.activeRepositoryId, inverse);
          if (!undoPrepared) throw new Error('Скасування перейменування не підтверджено.');
          const undoRelocation = await dependencies.rename(context.activeRepositoryId, nextPath, node.name);
          await finishRelocation(inverse, undoPrepared, undoRelocation?.updatedNotePaths ?? []);
        }),
        context.activeRepositoryId,
        [node.path, nextPath],
      );
      return true;
    }
  });

  const moveTreeNode = (node: WorkspaceFileNode, targetParentPath: string): Promise<void> => withRelocation(async () => {
    try {
      const target = targetParentPath ? `${targetParentPath}/${node.name}` : node.name;
      if (target === node.path) return;
      const context = dependencies.getContext();
      const collision = findWorkspaceNameCollision(
        node.name,
        context.fileNodes
          .filter(item => item.parentPath === targetParentPath && item.path !== node.path)
          .map(item => item.name),
      );
      if (collision) {
        throw new Error(collision === node.name
          ? `Переміщення скасовано: у папці призначення вже є «${collision}».`
          : `Переміщення скасовано: у папці призначення вже є «${collision}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`);
      }
      const pathChanges = buildPathChanges(context.fileNodes, node.path, target);
      const sensitive = await confirmNewlySensitive(pathChanges);
      if (!sensitive.allowed) return;
      await dependencies.flushPendingNoteSaves();
      dependencies.setStorageNotice(null);
      const prepared = await prepareLinkRewrites(context.activeRepositoryId, pathChanges);
      if (!prepared) return;
      const relocation = await dependencies.move(context.activeRepositoryId, node.path, targetParentPath);
      const updatedNotePaths = relocation?.updatedNotePaths ?? [];
      try {
        await finishRelocation(pathChanges, prepared, updatedNotePaths);
      } catch (error) {
        await refreshAfterRelocation(pathChanges, [...updatedNotePaths, ...prepared.rewrites.map(rewrite => rewrite.currentPath)]).catch(() => undefined);
        throw new Error(`Елемент переміщено, але оновлення посилань не завершено: ${error instanceof Error ? error.message : 'невідома помилка'}`);
      }
      noticeNewlySensitiveLocal(sensitive.newlySensitive);
      dependencies.setStorageError(null);
      if (dependencies.showUndoNotice) {
        dependencies.showUndoNotice(`Переміщено «${node.path}» → «${target}»`, () => withRelocation(async () => {
          assertRelocationUndoAvailable(context.activeRepositoryId, [target], [node.path]);
          const inverse = new Map([...pathChanges.entries()].map(([from, to]) => [to, from]));
          const undoPrepared = await prepareLinkRewrites(context.activeRepositoryId, inverse);
          if (!undoPrepared) throw new Error('Скасування переміщення не підтверджено.');
          const relocation = await dependencies.move(context.activeRepositoryId, target, node.parentPath);
          await finishRelocation(inverse, undoPrepared, relocation?.updatedNotePaths ?? []);
        }), context.activeRepositoryId, [node.path, target]);
      }
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося перемістити елемент.');
    }
  });

  const moveTreeNodes = (selected: WorkspaceFileNode[], targetParentPath: string): Promise<void> => withRelocation(async () => {
    const roots = normalizeSelectionRoots(selected).filter(node => node.parentPath !== targetParentPath);
    if (roots.length === 0) return;
    try {
      const context = dependencies.getContext();
      if (roots.some(node => node.kind === 'folder' && (targetParentPath === node.path || targetParentPath.startsWith(node.path + '/')))) {
        throw new Error('Не можна перемістити папку в себе або у власну підпапку.');
      }
      const rootIds = new Set(roots.map(node => node.id));
      const destinationNames = context.fileNodes
        .filter(node => node.parentPath === targetParentPath && !rootIds.has(node.id))
        .map(node => node.name);
      const collisions = roots.filter(node => findWorkspaceNameCollision(node.name, destinationNames));
      const duplicateNames = roots
        .map(node => node.name)
        .filter((name, index, names) => names.findIndex(other =>
          workspaceNameCollisionKey(other) === workspaceNameCollisionKey(name)) !== index);
      if (collisions.length || duplicateNames.length) {
        throw new Error(`Переміщення скасовано: у папці призначення вже є або повторюються назви: ${[...new Set([...collisions.map(node => node.name), ...duplicateNames])].join(', ')}. Жоден елемент не переміщено.`);
      }
      const pathChanges = new Map<string, string>();
      for (const node of roots) {
        const target = targetParentPath ? `${targetParentPath}/${node.name}` : node.name;
        for (const [from, to] of buildPathChanges(context.fileNodes, node.path, target)) pathChanges.set(from, to);
      }
      const sensitive = await confirmNewlySensitive(pathChanges);
      if (!sensitive.allowed) return;
      await dependencies.flushPendingNoteSaves();
      dependencies.setStorageNotice(null);
      const prepared = await prepareLinkRewrites(context.activeRepositoryId, pathChanges);
      if (!prepared) return;
      const updatedNotePaths: string[] = [];
      const moved: WorkspaceFileNode[] = [];
      try {
        for (const node of roots) {
          const relocation = await dependencies.move(context.activeRepositoryId, node.path, targetParentPath);
          updatedNotePaths.push(...(relocation?.updatedNotePaths ?? []));
          moved.push(node);
        }
      } catch (error) {
        await refreshAfterRelocation(pathChanges, updatedNotePaths).catch(() => undefined);
        throw new Error(`Переміщено ${moved.length} з ${roots.length} елементів, далі сталася помилка: ${error instanceof Error ? error.message : 'невідома помилка'}`);
      }
      try {
        await finishRelocation(pathChanges, prepared, updatedNotePaths);
      } catch (error) {
        await refreshAfterRelocation(pathChanges, [...updatedNotePaths, ...prepared.rewrites.map(rewrite => rewrite.currentPath)]).catch(() => undefined);
        throw new Error(`Елементи переміщено, але оновлення посилань не завершено: ${error instanceof Error ? error.message : 'невідома помилка'}`);
      }
      noticeNewlySensitiveLocal(sensitive.newlySensitive);
      dependencies.setStorageError(null);
      if (dependencies.showUndoNotice) {
        dependencies.showUndoNotice(
          `Переміщено елементів: ${roots.length} (${roots.map(node => node.path).join(', ')})`,
          () => withRelocation(async () => {
          assertRelocationUndoAvailable(
            context.activeRepositoryId,
            roots.map(node => targetParentPath ? `${targetParentPath}/${node.name}` : node.name),
            roots.map(node => node.path),
          );
          const inverse = new Map([...pathChanges.entries()].map(([from, to]) => [to, from]));
          const undoPrepared = await prepareLinkRewrites(context.activeRepositoryId, inverse);
          if (!undoPrepared) throw new Error('Скасування переміщення не підтверджено.');
          const undoUpdated: string[] = [];
          for (const node of [...roots].reverse()) {
            const currentPath = targetParentPath ? `${targetParentPath}/${node.name}` : node.name;
            const relocation = await dependencies.move(context.activeRepositoryId, currentPath, node.parentPath);
            undoUpdated.push(...(relocation?.updatedNotePaths ?? []));
          }
          await finishRelocation(inverse, undoPrepared, undoUpdated);
          }),
          context.activeRepositoryId,
          roots.flatMap(node => [node.path, targetParentPath ? `${targetParentPath}/${node.name}` : node.name]),
        );
      }
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося перемістити елементи.');
    }
  });

  const deleteTreeNodes = async (selected: WorkspaceFileNode[]): Promise<void> => {
    const roots = normalizeSelectionRoots(selected);
    if (roots.length === 0) return;
    if (roots.length === 1) { await deleteTreeNode(roots[0]); return; }
    const context = dependencies.getContext();
    const removedNodes = context.fileNodes.filter(item => roots.some(root => isPathWithin(item.path, root.path)));
    const removedIds = new Set(removedNodes.flatMap(item => item.documentId ? [item.documentId] : []));
    const removedNotes = context.notes.filter(note => removedIds.has(note.id));
    const removedBinaries = Object.values(context.binaryDocuments).filter(document => removedIds.has(document.id));
    const hasUnsavedChanges = removedNotes.some(note => context.dirtyNoteIds.has(note.id) || context.dirtyTitleNoteIds.has(note.id))
      || removedBinaries.some(document => context.binaryUiState[document.id]?.dirty);
    if (context.saveState === 'saving') {
      dependencies.setStorageError('Дочекайтеся завершення поточного збереження перед видаленням.');
      return;
    }
    const snapshots = dependencies.captureDeletionSnapshot
      ? await Promise.all(roots.map(root => dependencies.captureDeletionSnapshot!(context.activeRepositoryId, root.path).catch(() => null)))
      : [];
    const canUndo = snapshots.length === roots.length && snapshots.every(Boolean)
      && Boolean(dependencies.restoreDeletionSnapshot || dependencies.restoreDeletionSnapshots);
    const shown = roots.slice(0, 20).map(node => `• ${node.path}`);
    if (roots.length > shown.length) shown.push(`…і ще ${roots.length - shown.length}`);
    const confirmed = await dependencies.requestConfirmation({
      title: `Видалити вибрані елементи (${roots.length})?`,
      message: `Буде видалено елементів: ${roots.length}. Усередині папок разом: ${removedNodes.length}.`,
      details: [
        ...shown,
        ...attachmentDetails(snapshots),
        hasUnsavedChanges ? 'Незбережені зміни буде втрачено.' : '',
        canUndo
          ? 'Після видалення всю групу можна скасувати протягом 60 секунд; інші дії скасування не затирають.'
          : 'Скасування цього видалення недоступне.',
      ].filter(Boolean).join('\n'),
      confirmLabel: 'Видалити все вибране',
      danger: true,
    });
    if (!confirmed) return;
    try {
      dependencies.invalidatePendingSave();
      let deleted = 0;
      try {
        for (const root of roots) { await dependencies.remove(context.activeRepositoryId, root.path); deleted += 1; }
      } catch (error) {
        await dependencies.refreshFileNodes().catch(() => undefined);
        throw new Error(`Видалено ${deleted} з ${roots.length} елементів, далі сталася помилка: ${error instanceof Error ? error.message : 'невідома помилка'}`);
      }
      for (const note of removedNotes) {
        context.dirtyNoteIds.delete(note.id); context.dirtyTitleNoteIds.delete(note.id);
        dependencies.deleteEditorState(note.id); dependencies.deleteScrollPosition(note.id);
      }
      for (const tab of [...(context.workspace?.tabs ?? [])]) {
        if (removedIds.has(workspaceTabDocumentId(tab))) dependencies.commands.closeTab(tab.id);
      }
      if (context.workspace) dependencies.persistWorkspace();
      dependencies.setNotes(current => current.filter(note => !removedIds.has(note.id)));
      dependencies.setBinaryDocuments(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      dependencies.setBinaryUiState(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      if (context.attachmentsNoteId && removedIds.has(context.attachmentsNoteId)) dependencies.setAttachmentsNoteId(null);
      dependencies.setSelectedFolderPath(current => roots.some(root => isPathWithin(current, root.path)) ? '' : current);
      await dependencies.refreshFileNodes();
      dependencies.setStorageError(null);
      if (canUndo && dependencies.showUndoNotice) {
        dependencies.showUndoNotice(
          `Видалено елементів: ${roots.length} (${roots.map(root => root.path).join(', ')})`,
          async () => {
          if (dependencies.restoreDeletionSnapshots) await dependencies.restoreDeletionSnapshots(snapshots);
          else for (const snapshot of snapshots) await dependencies.restoreDeletionSnapshot!(snapshot);
          dependencies.setNotes(current => [...current.filter(note => !removedIds.has(note.id)), ...removedNotes]);
          dependencies.setBinaryDocuments(current => ({ ...current, ...Object.fromEntries(removedBinaries.map(document => [document.id, document])) }));
          await dependencies.refreshFileNodes();
          dependencies.persistWorkspace();
          },
          context.activeRepositoryId,
          roots.map(root => root.path),
        );
      }
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити елементи.');
    }
  };

  const deleteTreeNode = async (node: WorkspaceFileNode): Promise<void> => {
    const context = dependencies.getContext();
    const removedNodes = context.fileNodes.filter(item => isPathWithin(item.path, node.path));
    const removedIds = new Set(removedNodes.flatMap(item => item.documentId ? [item.documentId] : []));
    const removedNotes = context.notes.filter(note => removedIds.has(note.id));
    const removedBinaries = Object.values(context.binaryDocuments).filter(document => removedIds.has(document.id));
    const hasUnsavedChanges = removedNotes.some(note => context.dirtyNoteIds.has(note.id) || context.dirtyTitleNoteIds.has(note.id))
      || removedBinaries.some(document => context.binaryUiState[document.id]?.dirty);
    if (context.saveState === 'saving') {
      dependencies.setStorageError('Дочекайтеся завершення поточного збереження перед видаленням.');
      return;
    }
    const snapshot = dependencies.captureDeletionSnapshot
      ? await dependencies.captureDeletionSnapshot(context.activeRepositoryId, node.path).catch(() => null)
      : null;
    const canUndo = Boolean(snapshot && dependencies.restoreDeletionSnapshot);
    const details = [
      `Шлях: ${node.path}`,
      removedNotes.length ? `Нотаток: ${removedNotes.length}` : '',
      removedNodes.length - removedNotes.length ? `Інших елементів: ${removedNodes.length - removedNotes.length}` : '',
      ...attachmentDetails(snapshot ? [snapshot] : []),
      hasUnsavedChanges ? 'Незбережені зміни буде втрачено.' : '',
      canUndo
        ? 'Після видалення дію можна скасувати протягом 60 секунд; інші дії скасування не затирають.'
        : 'Скасування цього видалення недоступне.',
    ].filter(Boolean).join('\n');
    const confirmed = await dependencies.requestConfirmation({
      title: node.kind === 'folder' ? 'Видалити папку та весь її вміст?' : 'Видалити файл?',
      message: `«${node.path}»`,
      details,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    try {
      dependencies.invalidatePendingSave();
      await dependencies.remove(context.activeRepositoryId, node.path);
      for (const note of removedNotes) {
        context.dirtyNoteIds.delete(note.id);
        context.dirtyTitleNoteIds.delete(note.id);
        dependencies.deleteEditorState(note.id);
        dependencies.deleteScrollPosition(note.id);
      }
      for (const tab of [...(context.workspace?.tabs ?? [])]) {
        if (removedIds.has(workspaceTabDocumentId(tab))) {
          dependencies.commands.closeTab(tab.id);
        }
      }
      if (context.workspace) dependencies.persistWorkspace();
      dependencies.setNotes(current => current.filter(note => !removedIds.has(note.id)));
      dependencies.setBinaryDocuments(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      dependencies.setBinaryUiState(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      if (context.attachmentsNoteId && removedIds.has(context.attachmentsNoteId)) dependencies.setAttachmentsNoteId(null);
      dependencies.setSelectedFolderPath(current => isPathWithin(current, node.path) ? parentWorkspacePath(node.path) : current);
      await dependencies.refreshFileNodes();
      dependencies.setStorageError(null);
      if (snapshot && dependencies.restoreDeletionSnapshot && dependencies.showUndoNotice) {
        const restore = dependencies.restoreDeletionSnapshot;
        dependencies.showUndoNotice(`Видалено «${node.path}»`, async () => {
          await restore(snapshot);
          dependencies.setNotes(current => [...current.filter(note => !removedIds.has(note.id)), ...removedNotes]);
          dependencies.setBinaryDocuments(current => ({
            ...current,
            ...Object.fromEntries(removedBinaries.map(document => [document.id, document])),
          }));
          await dependencies.refreshFileNodes();
          dependencies.persistWorkspace();
        }, context.activeRepositoryId, [node.path]);
      }
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити елемент.');
    }
  };

  return { createFolder, renameTreeNode, renameTreeNodeTo, moveTreeNode, moveTreeNodes, deleteTreeNode, deleteTreeNodes };
}
