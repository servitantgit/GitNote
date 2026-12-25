import type { SetStateAction } from 'react';
import { documentVersionOf, StaleDocumentWriteError, type BinaryDocumentRecord, type DocumentVersion } from '../../core/domain/document-source';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { OfficeDocumentKind } from '../../modules/documents/create-office-document';

type SaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

export interface BinaryDocumentUiState {
  dirty: boolean;
  saveState: SaveState;
  printRequest: number;
  downloadRequest: number;
}

export interface BinaryDocumentOperationsContext {
  saveState: SaveState;
  activeRepositoryId: string;
  activeRepository: WorkspaceSnapshot['repositories'][number];
  selectedBranch?: string;
  defaultBranch?: string;
  selectedFolderPath: string;
  binaryDocuments: Record<string, BinaryDocumentRecord>;
  activeDocument: BinaryDocumentRecord | null;
  workingTreeCommitting: boolean;
}

export interface BinaryDocumentOperationsDependencies {
  localRepositoryId: string;
  getContext(): BinaryDocumentOperationsContext;
  createOfficeDocumentBlob(kind: OfficeDocumentKind): Promise<Blob>;
  validateName(name: string): string;
  canImport(name: string, mediaType: string): boolean;
  listFolder(repositoryId: string, path: string): Promise<Array<{ name: string }>>;
  requestPrompt(options: { title: string; label: string; initialValue: string; placeholder?: string; details?: string; confirmLabel: string }): Promise<string | null>;
  createBinaryDocument(document: BinaryDocumentRecord, path: string): Promise<unknown>;
  createFolder(repositoryId: string, parentPath: string, name: string): Promise<unknown>;
  setStorageNotice(value: string | null): void;
  readBinaryDocument(id: string): Promise<BinaryDocumentRecord>;
  writeBinaryDocument(id: string, content: Blob, expected: DocumentVersion): Promise<unknown>;
  removeWorkspaceFile(repositoryId: string, path: string): Promise<void>;
  removeBinaryDocument(id: string): Promise<void>;
  refreshFileNodes(): Promise<void>;
  requestConfirmation(options: {
    title: string;
    message: string;
    confirmLabel: string;
    danger: boolean;
  }): Promise<boolean>;
  openTab(tab: WorkspaceSnapshot['tabs'][number]): void;
  closeTab(tabId: string): void;
  persistWorkspace(): void;
  setBinaryDocuments(updater: SetStateAction<Record<string, BinaryDocumentRecord>>): void;
  setBinaryUiState(updater: SetStateAction<Record<string, BinaryDocumentUiState>>): void;
  setStorageError(value: string | null): void;
}

function binaryTab(document: BinaryDocumentRecord, branch: string): WorkspaceSnapshot['tabs'][number] {
  return {
    id: `binary:${document.id}`,
    repositoryId: document.repositoryId,
    branch,
    documentType: 'binary',
    documentId: document.id,
    title: document.title,
    openedAt: Date.now(),
  };
}

function initialBinaryUiState(): BinaryDocumentUiState {
  return { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 };
}

/** Owns local binary-document creation, import, persistence and deletion workflows. */
export function createBinaryDocumentOperationsController(dependencies: BinaryDocumentOperationsDependencies) {
  const createOfficeDocument = async (kind: OfficeDocumentKind): Promise<void> => {
    const context = dependencies.getContext();
    if (context.saveState === 'loading') return;
    const definitions: Record<OfficeDocumentKind, { mediaType: string }> = {
      docx: { mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      xlsx: { mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      pptx: { mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    };
    try {
      const repositoryId = context.activeRepositoryId;
      const targetFolder = context.selectedFolderPath || (repositoryId === dependencies.localRepositoryId ? 'Documents' : '');
      const definition = definitions[kind];
      const extension = '.' + kind;
      const enteredName = await dependencies.requestPrompt({
        title: 'Створити файл',
        label: `Назва файлу (${extension})`,
        initialValue: '',
        placeholder: `Назва файлу або назва${extension}`,
        details: `Розташування: ${targetFolder || 'Корінь робочого простору'}`,
        confirmLabel: 'Створити',
      });
      if (enteredName === null) return;
      const safeName = dependencies.validateName(enteredName);
      const title = safeName.toLocaleLowerCase().endsWith(extension) ? safeName : safeName + extension;
      const existing = await dependencies.listFolder(repositoryId, targetFolder);
      if (existing.some(node => node.name.toLocaleLowerCase() === title.toLocaleLowerCase())) {
        throw new Error(`Файл «${title}» уже існує в цій папці.`);
      }
      const content = await dependencies.createOfficeDocumentBlob(kind);
      const now = Date.now();
      const document: BinaryDocumentRecord = {
        id: crypto.randomUUID(),
        repositoryId,
        title,
        path: targetFolder ? targetFolder + '/' + title : title,
        content,
        mediaType: content.type || definition.mediaType,
        size: content.size,
        syncState: 'local',
        createdAt: now,
        updatedAt: now,
      };
      await dependencies.createBinaryDocument(document, document.path!);
      const stored = await dependencies.readBinaryDocument(document.id);
      await dependencies.refreshFileNodes();
      dependencies.setBinaryDocuments(current => ({ ...current, [stored.id]: stored }));
      dependencies.setBinaryUiState(current => ({ ...current, [stored.id]: initialBinaryUiState() }));
      dependencies.openTab(binaryTab(stored, context.selectedBranch ?? context.defaultBranch ?? 'main'));
      dependencies.persistWorkspace();
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося створити Office-документ.');
    }
  };

  const importBinaryDocument = async (file: File): Promise<void> => {
    try {
      const name = dependencies.validateName(file.name);
      if (!dependencies.canImport(name, file.type)) {
        throw new Error('Підтримуються формати DOCX, XLSX, PPTX, MD, TXT і текстові конфіги (JSON, YAML, TOML, INI, XML, .gitignore), HTML, SVG, PDF та поширені формати зображень.');
      }
      const context = dependencies.getContext();
      const targetFolder = context.selectedFolderPath || (context.activeRepositoryId === dependencies.localRepositoryId ? 'Documents' : '');
      const path = targetFolder ? `${targetFolder}/${name}` : name;
      const now = Date.now();
      const document: BinaryDocumentRecord = {
        id: crypto.randomUUID(),
        repositoryId: context.activeRepositoryId,
        title: name,
        path,
        content: file,
        mediaType: file.type || 'application/octet-stream',
        size: file.size,
        syncState: 'local',
        createdAt: now,
        updatedAt: now,
      };
      await dependencies.createBinaryDocument(document, path);
      const stored = await dependencies.readBinaryDocument(document.id);
      await dependencies.refreshFileNodes();
      dependencies.setBinaryDocuments(current => ({ ...current, [document.id]: stored }));
      dependencies.openTab(binaryTab(stored, context.selectedBranch ?? context.defaultBranch ?? 'main'));
      dependencies.persistWorkspace();
      dependencies.setBinaryUiState(current => ({ ...current, [document.id]: initialBinaryUiState() }));
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося імпортувати документ.');
    }
  };

  const saveBinaryDocument = async (documentId: string, content: Blob, expectedOverride?: DocumentVersion): Promise<void> => {
    dependencies.setBinaryUiState(current => ({
      ...current,
      [documentId]: { ...(current[documentId] ?? initialBinaryUiState()), saveState: 'saving' },
    }));
    try {
      const known = dependencies.getContext().binaryDocuments[documentId];
      const expected = expectedOverride ?? (known ? documentVersionOf(known) : undefined);
      if (!expected) throw new Error('Документ не знайдено у відкритому робочому просторі.');
      await dependencies.writeBinaryDocument(documentId, content, expected);
      const refreshed = await dependencies.readBinaryDocument(documentId);
      dependencies.setBinaryDocuments(current => ({ ...current, [documentId]: refreshed }));
      dependencies.setBinaryUiState(current => ({
        ...current,
        [documentId]: { ...(current[documentId] ?? initialBinaryUiState()), dirty: false, saveState: 'saved' },
      }));
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setBinaryUiState(current => ({
        ...current,
        [documentId]: { ...(current[documentId] ?? { ...initialBinaryUiState(), dirty: true }), saveState: 'error' },
      }));
      // Stale-window conflicts get their own recovery dialog in App.
      if (!(error instanceof StaleDocumentWriteError)) {
        dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти документ.');
      }
      throw error;
    }
  };

  const deleteActiveBinaryDocument = async (): Promise<void> => {
    const document = dependencies.getContext().activeDocument;
    if (!document) return;
    const confirmed = await dependencies.requestConfirmation({
      title: 'Видалити документ?',
      message: `«${document.title}» буде видалено з локального сховища.`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    try {
      if (document.path) await dependencies.removeWorkspaceFile(document.repositoryId, document.path);
      else await dependencies.removeBinaryDocument(document.id);
      dependencies.closeTab(`binary:${document.id}`);
      dependencies.setBinaryDocuments(current => {
        const next = { ...current };
        delete next[document.id];
        return next;
      });
      dependencies.setBinaryUiState(current => {
        const next = { ...current };
        delete next[document.id];
        return next;
      });
      dependencies.persistWorkspace();
      await dependencies.refreshFileNodes();
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити документ.');
    }
  };

  const importExternalFiles = async (
    files: Array<{ file: File; relativePath: string }>,
    targetFolderPath: string,
  ): Promise<void> => {
    const context = dependencies.getContext();
    let imported = 0;
    let skipped = 0;
    const ensuredFolders = new Set<string>();
    const ensureFolder = async (folderPath: string): Promise<void> => {
      if (!folderPath || ensuredFolders.has(folderPath)) return;
      const segments = folderPath.split('/');
      let current = '';
      for (const segment of segments) {
        const parent = current;
        current = current ? `${current}/${segment}` : segment;
        if (ensuredFolders.has(current)) continue;
        try {
          await dependencies.createFolder(context.activeRepositoryId, parent, segment);
        } catch {
          // Folder may already exist; file creation below is the real check.
        }
        ensuredFolders.add(current);
      }
    };
    for (const { file, relativePath } of files) {
      try {
        const segments = relativePath.split('/').filter(Boolean).map(segment => dependencies.validateName(segment));
        const name = segments[segments.length - 1];
        if (!name || !dependencies.canImport(name, file.type)) { skipped += 1; continue; }
        const folderPath = [targetFolderPath, ...segments.slice(0, -1)].filter(Boolean).join('/');
        await ensureFolder(folderPath);
        const path = folderPath ? `${folderPath}/${name}` : name;
        const now = Date.now();
        const document: BinaryDocumentRecord = {
          id: crypto.randomUUID(),
          repositoryId: context.activeRepositoryId,
          title: name,
          path,
          content: file,
          mediaType: file.type || 'application/octet-stream',
          size: file.size,
          syncState: 'local',
          createdAt: now,
          updatedAt: now,
        };
        await dependencies.createBinaryDocument(document, path);
        const stored = await dependencies.readBinaryDocument(document.id);
        dependencies.setBinaryDocuments(current => ({ ...current, [document.id]: stored }));
        dependencies.setBinaryUiState(current => ({ ...current, [document.id]: initialBinaryUiState() }));
        imported += 1;
      } catch {
        skipped += 1;
      }
    }
    await dependencies.refreshFileNodes();
    dependencies.setStorageError(null);
    dependencies.setStorageNotice(skipped
      ? `Імпортовано файлів: ${imported}. Пропущено: ${skipped} (непідтримуваний формат або шлях уже існує).`
      : `Імпортовано файлів: ${imported}.`);
  };

  return { createOfficeDocument, importBinaryDocument, importExternalFiles, saveBinaryDocument, deleteActiveBinaryDocument };
}
