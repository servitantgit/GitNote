import type { SetStateAction } from 'react';
import { documentVersionOf, StaleDocumentWriteError, type BinaryDocumentRecord, type DocumentVersion } from '../../core/domain/document-source';
import {
  classifySensitiveWorkspacePath,
  isConfirmableSensitiveReason,
  type SensitivePathReason,
} from '../../core/domain/sensitive-path';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { OfficeDocumentKind } from '../../modules/documents/create-office-document';
import { workspaceNameCollisionKey } from '../../core/domain/workspace-file-system';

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
  requestCreate(options: import('../../modules/workspace/WorkspaceActionDialog').WorkspaceCreateDialogOptions): Promise<string | null>;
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
  requestChoice(options: {
    title: string;
    message: string;
    details?: string;
    warning?: boolean;
    choices: Array<{ id: string; label: string; tone?: 'primary' | 'danger' | 'secondary'; autofocus?: boolean }>;
    cancelLabel: string;
  }): Promise<string | null>;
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
  interface ImportCandidate { path: string; reason: SensitivePathReason | null }
  /**
   * Sensitive-path quarantine, decided before anything is created.
   * Returns which candidate paths may proceed; hard-skipped paths
   * (.git/**, secret material) never proceed but are always named.
   */
  const quarantineSensitiveImports = async (
    candidates: ImportCandidate[],
  ): Promise<{ proceed: Set<string>; skippedSensitive: string[]; cancelled: boolean }> => {
    const context = dependencies.getContext();
    const confirmable = candidates.filter(c => c.reason && isConfirmableSensitiveReason(c.reason));
    const hard = candidates.filter(c => c.reason && !isConfirmableSensitiveReason(c.reason));
    const all = new Set(candidates.map(c => c.path));
    if (confirmable.length === 0 && hard.length === 0) {
      return { proceed: all, skippedSensitive: [], cancelled: false };
    }
    const hardPaths = hard.map(c => c.path);
    if (context.activeRepositoryId === dependencies.localRepositoryId) {
      // Proportionate locally: nothing is sent anywhere, but name them.
      const named = [...confirmable.map(c => c.path), ...hardPaths];
      dependencies.setStorageNotice(
        `Схоже на секрети: ${named.join(', ')}. `
        + (confirmable.length ? 'Імпортовані файли лише в цьому браузері й на GitHub не надсилаються. ' : '')
        + (hard.length ? 'Файли .git і секретний матеріал не імпортуються.' : ''),
      );
      return {
        proceed: new Set(candidates.filter(c => !hardPaths.includes(c.path)).map(c => c.path)),
        skippedSensitive: hardPaths,
        cancelled: false,
      };
    }
    const repository = context.activeRepository;
    const visibility = repository.isPrivate === true
      ? 'репозиторій приватний'
      : repository.isPrivate === false
        ? 'репозиторій публічний — вміст буде видно всім в інтернеті'
        : 'видимість репозиторію невідома — вважайте його публічним';
    const details = [
      ...(confirmable.length ? ['Можна імпортувати після підтвердження:', ...confirmable.map(c => `• ${c.path}`)] : []),
      ...(hard.length ? ['Не імпортуються ніколи (.git або секретний матеріал):', ...hard.map(c => `• ${c.path}`)] : []),
    ].join('\n');
    const choice = await dependencies.requestChoice({
      title: 'Схоже на секрети',
      message: `Ці файли схожі на секрети. Робочий простір підключено до ${repository.owner}/${repository.name} (${visibility}). Після збереження на GitHub вміст потрапить в історію комітів; пізніше видалення історію не очистить.`,
      details,
      warning: true,
      choices: [
        { id: 'skip', label: 'Пропустити ці файли', tone: 'primary', autofocus: true },
        ...(confirmable.length
          ? [{ id: 'include', label: 'Імпортувати включно з ними', tone: 'danger' as const }]
          : []),
      ],
      cancelLabel: 'Скасувати імпорт',
    });
    if (choice === null) return { proceed: new Set(), skippedSensitive: [], cancelled: true };
    if (choice === 'include') {
      return {
        proceed: new Set(candidates.filter(c => !hardPaths.includes(c.path)).map(c => c.path)),
        skippedSensitive: hardPaths,
        cancelled: false,
      };
    }
    const skipped = [...confirmable.map(c => c.path), ...hardPaths];
    return {
      proceed: new Set(candidates.filter(c => !skipped.includes(c.path)).map(c => c.path)),
      skippedSensitive: skipped,
      cancelled: false,
    };
  };

  const createOfficeDocument = async (kind: OfficeDocumentKind): Promise<void> => {
    const context = dependencies.getContext();
    if (context.saveState === 'loading') return;
    const definitions: Record<OfficeDocumentKind, { mediaType: string; title: string; label: string }> = {
      docx: {
        mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        title: 'Створити документ Word',
        label: 'Назва документа Word',
      },
      xlsx: {
        mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        title: 'Створити таблицю Excel',
        label: 'Назва таблиці Excel',
      },
      pptx: {
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        title: 'Створити презентацію PowerPoint',
        label: 'Назва презентації PowerPoint',
      },
    };
    try {
      const repositoryId = context.activeRepositoryId;
      const targetFolder = context.selectedFolderPath || (repositoryId === dependencies.localRepositoryId ? 'Documents' : '');
      const definition = definitions[kind];
      const extension = '.' + kind;
      const existing = await dependencies.listFolder(repositoryId, targetFolder);
      const title = await dependencies.requestCreate({
        title: definition.title,
        label: definition.label,
        initialValue: '',
        placeholder: 'Наприклад, Рахунок за грудень',
        targetFolder,
        extension,
        siblingNames: existing.map(node => node.name),
        confirmLabel: 'Створити',
      });
      if (title === null) return;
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
      const reason = classifySensitiveWorkspacePath(name);
      if (!dependencies.canImport(name, file.type) && !(reason && !isConfirmableSensitiveReason(reason))) {
        throw new Error('Підтримуються формати DOCX, XLSX, PPTX, MD, TXT і текстові конфіги (JSON, YAML, TOML, INI, XML, .gitignore), HTML, SVG, PDF та поширені формати зображень.');
      }
      const context = dependencies.getContext();
      const targetFolder = context.selectedFolderPath || (context.activeRepositoryId === dependencies.localRepositoryId ? 'Documents' : '');
      const path = targetFolder ? `${targetFolder}/${name}` : name;
      const quarantine = await quarantineSensitiveImports([
        { path, reason: classifySensitiveWorkspacePath(path) },
      ]);
      if (quarantine.cancelled) return;
      if (!quarantine.proceed.has(path)) {
        dependencies.setStorageNotice(`Файл «${path}» пропущено: схоже на секрети.`);
        return;
      }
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
    // Preflight: decide the fate of sensitive paths before creating any
    // folder or document, so "cancel" really creates nothing.
    interface Prepared { file: File; name: string; folderPath: string; path: string; reason: SensitivePathReason | null }
    const prepared: Prepared[] = [];
    const preparedFileKeys = new Set<string>();
    const canonicalFolderSegments = new Map<string, string>();
    let skipped = 0;
    for (const { file, relativePath } of files) {
      try {
        const segments = relativePath.split('/').filter(Boolean).map(segment => dependencies.validateName(segment));
        const name = segments[segments.length - 1];
        if (!name) { skipped += 1; continue; }
        const folderSegments = segments.slice(0, -1).map((segment, index, all) => {
          const parentKey = all.slice(0, index).map(part => workspaceNameCollisionKey(part)).join('/');
          const key = `${workspaceNameCollisionKey(targetFolderPath)}/${parentKey}/${workspaceNameCollisionKey(segment)}`;
          const canonical = canonicalFolderSegments.get(key) ?? segment;
          canonicalFolderSegments.set(key, canonical);
          return canonical;
        });
        const folderPath = [targetFolderPath, ...folderSegments].filter(Boolean).join('/');
        const path = folderPath ? `${folderPath}/${name}` : name;
        const fileKey = `${folderPath.split('/').map(part => workspaceNameCollisionKey(part)).join('/')}/${workspaceNameCollisionKey(name)}`;
        if (preparedFileKeys.has(fileKey)) { skipped += 1; continue; }
        preparedFileKeys.add(fileKey);
        const reason = classifySensitiveWorkspacePath(path);
        if (!dependencies.canImport(name, file.type) && !(reason && !isConfirmableSensitiveReason(reason))) {
          skipped += 1;
          continue;
        }
        prepared.push({ file, name, folderPath, path, reason });
      } catch {
        skipped += 1;
      }
    }
    const quarantine = await quarantineSensitiveImports(
      prepared.map(item => ({ path: item.path, reason: item.reason })),
    );
    if (quarantine.cancelled) {
      dependencies.setStorageNotice('Імпорт скасовано. Жодного файла не створено.');
      return;
    }
    let imported = 0;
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
    for (const item of prepared) {
      if (!quarantine.proceed.has(item.path)) continue;
      try {
        await ensureFolder(item.folderPath);
        const now = Date.now();
        const document: BinaryDocumentRecord = {
          id: crypto.randomUUID(),
          repositoryId: context.activeRepositoryId,
          title: item.name,
          path: item.path,
          content: item.file,
          mediaType: item.file.type || 'application/octet-stream',
          size: item.file.size,
          syncState: 'local',
          createdAt: now,
          updatedAt: now,
        };
        await dependencies.createBinaryDocument(document, item.path);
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
    const parts = [`Імпортовано файлів: ${imported}.`];
    if (quarantine.skippedSensitive.length > 0) {
      parts.push(`Пропущено схоже на секрети: ${quarantine.skippedSensitive.join(', ')}.`);
    }
    if (skipped > 0) {
      parts.push(`Пропущено: ${skipped} (непідтримуваний формат або шлях уже існує).`);
    }
    // Local quarantine already set a named notice; keep it when nothing else to add.
    if (!(context.activeRepositoryId === dependencies.localRepositoryId
      && quarantine.skippedSensitive.length === 0
      && prepared.some(item => item.reason))) {
      dependencies.setStorageNotice(parts.join(' '));
    }
  };

  return { createOfficeDocument, importBinaryDocument, importExternalFiles, saveBinaryDocument, deleteActiveBinaryDocument };
}
