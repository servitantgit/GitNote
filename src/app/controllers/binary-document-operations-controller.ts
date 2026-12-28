import type { SetStateAction } from 'react';
import {
  documentVersionOf,
  StaleDocumentWriteError,
  type BinaryDocumentRecord,
  type DocumentRecord,
  type DocumentSyncState,
  type DocumentVersion,
} from '../../core/domain/document-source';
import {
  classifySensitiveWorkspacePath,
  isConfirmableSensitiveReason,
  type SensitivePathReason,
} from '../../core/domain/sensitive-path';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { OfficeDocumentKind } from '../../modules/documents/create-office-document';
import {
  workspaceNameCollisionKey,
  workspacePathName,
  type WorkspaceFileNode,
} from '../../core/domain/workspace-file-system';
import { splitWorkspaceRenameName } from '../../core/domain/workspace-rename';
import {
  formatGitHubFileSize,
  githubFileSizeLines,
  partitionGitHubFileSizes,
} from '../../core/domain/github-file-size';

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
  createNoteDocument?(document: DocumentRecord, path: string): Promise<DocumentRecord>;
  onNoteImported?(note: DocumentRecord, replacedBinaryId?: string): void;
  flushPendingNoteSaves?(): Promise<void>;
  listWorkspaceNodes?(repositoryId: string): Promise<Array<WorkspaceFileNode & {
    documentKind?: 'note' | 'binary' | 'remote';
    documentUpdatedAt?: number;
    documentVersion?: DocumentVersion;
    documentSyncState?: DocumentSyncState;
    documentDirty?: boolean;
  }>>;
  replaceWorkspaceFile?(
    repositoryId: string,
    path: string,
    content: Blob,
    mediaType: string,
    expectedUpdatedAt?: number,
  ): Promise<BinaryDocumentRecord>;
  replaceWorkspaceNote?(
    repositoryId: string,
    path: string,
    content: string,
    expectedVersion?: DocumentVersion,
  ): Promise<{ note: DocumentRecord; replacedBinaryId?: string }>;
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

function noteTab(document: DocumentRecord, branch: string): WorkspaceSnapshot['tabs'][number] {
  return {
    id: `note:${document.id}`,
    repositoryId: document.repositoryId,
    branch,
    documentType: 'note',
    documentId: document.id,
    noteId: document.id,
    title: document.title,
    openedAt: Date.now(),
  };
}

function isImportedMarkdownName(name: string): boolean {
  return /\.md$/i.test(name);
}

async function readImportedFileBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Не вдалося прочитати файл.'));
    reader.readAsArrayBuffer(file);
  });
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
      // Named in the import report; do not set a notice the report replaces.
      void named;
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

  type ImportOutcome =
    | 'imported' | 'replaced' | 'kept-both' | 'skipped' | 'failed';
  interface ImportReportEntry {
    sourcePath: string;
    destinationPath?: string;
    outcome: ImportOutcome;
    reason?: string;
  }
  interface PreparedImport {
    file: File;
    name: string;
    folderPath: string;
    path: string;
    sourcePath: string;
    reason: SensitivePathReason | null;
    duplicate: boolean;
    markdownContent?: string;
  }

  const reportLines = (entries: ImportReportEntry[]): string[] => entries.map(entry => {
    const destination = entry.destinationPath && entry.destinationPath !== entry.sourcePath
      ? ` → ${entry.destinationPath}` : '';
    const label = {
      imported: 'Імпортовано',
      replaced: 'Замінено',
      'kept-both': 'Залишено обидва',
      skipped: 'Пропущено',
      failed: 'Не вдалося',
    }[entry.outcome];
    return `• ${label}: ${entry.sourcePath}${destination}${entry.reason ? ` — ${entry.reason}` : ''}`;
  });

  const importBatch = async (
    files: Array<{ file: File; relativePath: string }>,
    targetFolderPath: string,
    options: { openSingle: boolean; showReportDialog: boolean },
  ): Promise<void> => {
    const context = dependencies.getContext();
    const report: ImportReportEntry[] = [];
    const prepared: PreparedImport[] = [];
    const preparedKeys = new Set<string>();
    for (const { file, relativePath } of files) {
      const sourcePath = [targetFolderPath, relativePath].filter(Boolean).join('/');
      try {
        const segments = relativePath.split('/').filter(Boolean).map(segment => dependencies.validateName(segment));
        const name = segments[segments.length - 1];
        if (!name) {
          report.push({ sourcePath, outcome: 'skipped', reason: 'порожня назва' });
          continue;
        }
        const folderPath = [targetFolderPath, ...segments.slice(0, -1)].filter(Boolean).join('/');
        const path = folderPath ? `${folderPath}/${name}` : name;
        const reason = classifySensitiveWorkspacePath(path);
        if (!dependencies.canImport(name, file.type) && !(reason && !isConfirmableSensitiveReason(reason))) {
          report.push({ sourcePath: path, outcome: 'skipped', reason: 'непідтримуваний формат' });
          continue;
        }
        const key = path.split('/').map(part => workspaceNameCollisionKey(part)).join('/');
        const duplicate = preparedKeys.has(key);
        preparedKeys.add(key);
        prepared.push({ file, name, folderPath, path, sourcePath: path, reason, duplicate });
      } catch (error) {
        report.push({
          sourcePath,
          outcome: 'skipped',
          reason: error instanceof Error ? error.message : 'неприпустима назва',
        });
      }
    }

    const quarantine = await quarantineSensitiveImports(
      [...new Map(prepared.map(item => [item.path, { path: item.path, reason: item.reason }])).values()],
    );
    if (quarantine.cancelled) {
      dependencies.setStorageNotice('Імпорт скасовано. Жодного файла не створено.');
      return;
    }
    let active: PreparedImport[] = [];
    for (const item of prepared) {
      if (quarantine.proceed.has(item.path)) active.push(item);
      else report.push({ sourcePath: item.path, outcome: 'skipped', reason: 'схоже на секрети' });
    }

    // An open note may hold edits not yet autosaved. Flush before taking the
    // collision snapshot so replace CAS compares the stored version the user
    // actually sees; a stale/conflicting note stops the import unwritten.
    if (active.length > 0 && dependencies.flushPendingNoteSaves) {
      try {
        await dependencies.flushPendingNoteSaves();
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Не вдалося зберегти відкриту нотатку.';
        dependencies.setStorageError(message);
        dependencies.setStorageNotice('Імпорт зупинено до запису файлів: спочатку розв’яжіть збереження відкритої нотатки.');
        return;
      }
    }

    // Preflight against one tree snapshot, before creating folders/files.
    const existingNodes = dependencies.listWorkspaceNodes
      ? await dependencies.listWorkspaceNodes(context.activeRepositoryId)
      : [];
    const nodeByKey = new Map(existingNodes.map(node => [
      node.path.split('/').map(part => workspaceNameCollisionKey(part)).join('/'), node,
    ]));
    const pathKey = (path: string) => path.split('/').map(part => workspaceNameCollisionKey(part)).join('/');
    // Canonicalize folder segments to an existing folder's real spelling.
    for (const item of active) {
      if (!item.folderPath) continue;
      const segments = item.folderPath.split('/');
      let current = '';
      const canonical: string[] = [];
      for (const segment of segments) {
        const candidate = current ? `${current}/${segment}` : segment;
        const existing = nodeByKey.get(pathKey(candidate));
        const realSegment = existing?.kind === 'folder' ? existing.name : segment;
        canonical.push(realSegment);
        current = canonical.join('/');
      }
      item.folderPath = canonical.join('/');
      item.path = `${item.folderPath}/${item.name}`;
    }
    // Large-file preflight for GitHub workspaces, after sensitive
    // quarantine and destination canonicalization, before collision
    // choices and before any folder/file write. GitHub warns above
    // 50 MiB and blocks regular-repository files above 100 MiB; importing
    // a blocked file would only fail later at commit time.
    if (context.activeRepositoryId !== dependencies.localRepositoryId) {
      const sized = active.map(item => ({ item, path: item.path, size: item.file.size }));
      const { warning, blocked } = partitionGitHubFileSizes(sized);
      if (warning.length > 0 || blocked.length > 0) {
        const repository = context.activeRepository;
        const details = [
          ...(blocked.length ? [
            'GitHub заблокує ці файли (ліміт 100 MiB), імпортувати їх у цей простір не можна:',
            ...githubFileSizeLines(blocked),
          ] : []),
          ...(warning.length ? [
            'GitHub попереджає про файли понад 50 MiB; збереження може бути повільним і важким для браузера:',
            ...githubFileSizeLines(warning),
          ] : []),
        ].join('\n');
        const choice = await dependencies.requestChoice({
          title: 'Великі файли для GitHub',
          message: `Робочий простір підключено до ${repository.owner}/${repository.name}. Нічого ще не записано. Оберіть, що робити з великими файлами; решта імпортується у будь-якому разі.`,
          details,
          warning: true,
          choices: [
            { id: 'skip-large', label: 'Пропустити великі файли', tone: 'primary', autofocus: true },
            ...(warning.length ? [{
              id: 'import-warning',
              label: blocked.length
                ? 'Імпортувати понад 50 MiB, заблоковані пропустити'
                : 'Імпортувати все одно',
              tone: 'danger' as const,
            }] : []),
          ],
          cancelLabel: 'Скасувати весь імпорт',
        });
        if (choice === null) {
          dependencies.setStorageNotice('Імпорт скасовано. Жодного файла не створено.');
          return;
        }
        const blockedItems = new Set(blocked.map(entry => entry.item));
        const warningItems = new Set(warning.map(entry => entry.item));
        const skippedLarge = new Set<PreparedImport>([
          ...blockedItems,
          ...(choice === 'skip-large' ? warningItems : []),
        ]);
        for (const item of active) {
          if (!skippedLarge.has(item)) continue;
          report.push({
            sourcePath: item.path,
            outcome: 'skipped',
            reason: blockedItems.has(item)
              ? `перевищує ліміт GitHub 100 MiB (розмір ${formatGitHubFileSize(item.file.size)}); файл не імпортовано`
              : `пропущено за вибором: розмір ${formatGitHubFileSize(item.file.size)}, GitHub попереджає про файли понад 50 MiB`,
          });
        }
        active = active.filter(item => !skippedLarge.has(item));
      }
    }

    // Markdown becomes a real note, decoded exactly like a note opened from
    // GitHub: fatal UTF-8, BOM removed by TextDecoder, line endings kept.
    // This runs after quarantine and large-file preflight, but before
    // collision choices or writes, so invalid UTF-8 is named and skipped
    // without creating a corrupt note or its parent folders.
    const decodable: PreparedImport[] = [];
    for (const item of active) {
      if (!isImportedMarkdownName(item.name)) {
        decodable.push(item);
        continue;
      }
      if (!dependencies.createNoteDocument) {
        report.push({
          sourcePath: item.path,
          outcome: 'skipped',
          reason: 'імпорт Markdown-нотаток недоступний у цьому робочому просторі',
        });
        continue;
      }
      let bytes: ArrayBuffer;
      try {
        bytes = await readImportedFileBytes(item.file);
      } catch (error) {
        report.push({
          sourcePath: item.path,
          outcome: 'failed',
          reason: error instanceof Error ? error.message : 'не вдалося прочитати файл',
        });
        continue;
      }
      try {
        item.markdownContent = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        decodable.push(item);
      } catch {
        report.push({
          sourcePath: item.path,
          outcome: 'skipped',
          reason: 'не є коректним UTF-8; файл не імпортовано й вміст не змінено',
        });
      }
    }
    active = decodable;

    // Duplicate flags were assigned before quarantine/large-file/UTF-8
    // filtering. Recompute them over files that can actually be written, so
    // a skipped first copy does not turn a valid second copy into a duplicate.
    const activeKeys = new Set<string>();
    for (const item of active) {
      const key = pathKey(item.path);
      item.duplicate = activeKeys.has(key);
      activeKeys.add(key);
    }

    interface Collision {
      item: PreparedImport;
      existingPath: string;
      replaceable: boolean;
      keepBoth: boolean;
      reason: string;
    }
    const collisions: Collision[] = [];
    for (const item of active) {
      const existing = nodeByKey.get(pathKey(item.path));
      const ancestorFile = item.folderPath
        ? item.folderPath.split('/').map((_, index, all) => all.slice(0, index + 1).join('/'))
          .map(path => nodeByKey.get(pathKey(path))).find(node => node?.kind === 'file')
        : undefined;
      if (item.duplicate) {
        collisions.push({
          item, existingPath: item.path, replaceable: false, keepBoth: true,
          reason: 'дубль у цьому ж імпорті',
        });
      } else if (ancestorFile) {
        collisions.push({
          item, existingPath: ancestorFile.path, replaceable: false, keepBoth: false,
          reason: `шлях блокує файл «${ancestorFile.path}»`,
        });
      } else if (existing?.kind === 'folder') {
        collisions.push({
          item, existingPath: existing.path, replaceable: false, keepBoth: true,
          reason: 'на цьому шляху вже є папка',
        });
      } else if (existing) {
        const isNote = existing.documentKind === 'note';
        const isMarkdown = isImportedMarkdownName(item.name);
        const dirtyBinary = existing.documentKind === 'binary' && existing.documentDirty;
        collisions.push({
          item,
          existingPath: existing.path,
          replaceable: !dirtyBinary && (isMarkdown
            ? Boolean(dependencies.replaceWorkspaceNote)
            : !isNote && Boolean(dependencies.replaceWorkspaceFile)),
          keepBoth: !splitWorkspaceRenameName(item.name, 'file').wholeNameProtected,
          reason: dirtyBinary
            ? 'на цьому шляху відкритий файл із незбереженими змінами; заміна недоступна, доки їх не збережено'
            : isMarkdown && isNote
              ? existing.documentSyncState === 'conflict'
                ? 'на цьому шляху нотатка з конфліктом версій; заміна перезапише її вміст'
                : 'на цьому шляху нотатка'
              : isMarkdown && existing.documentKind === 'binary'
                ? 'на цьому шляху файл іншого типу; явна заміна перетворить його на нотатку'
                : isMarkdown
                  ? 'на цьому шляху файл із GitHub'
                  : isNote
                    ? 'на цьому шляху нотатка; заміна не перетворює її на інший тип файла'
                    : 'файл уже існує',
        });
      }
    }

    let collisionChoice = 'skip' as 'skip' | 'keep-both' | 'replace';
    if (collisions.length > 0) {
      const choice = await dependencies.requestChoice({
        title: 'Файли вже існують',
        message: `Цільова папка: ${targetFolderPath || 'корінь робочого простору'}. `
          + 'Нічого ще не записано. Оберіть, що робити з колізіями; решта файлів імпортується у будь-якому разі.',
        details: collisions.map(collision =>
          `• ${collision.item.path} — ${collision.reason}`
          + (collision.existingPath !== collision.item.path ? ` (наявний шлях: ${collision.existingPath})` : ''),
        ).join('\n'),
        warning: true,
        choices: [
          { id: 'skip', label: 'Пропустити ці файли', tone: 'primary', autofocus: true },
          { id: 'keep-both', label: 'Залишити обидва' },
          ...(collisions.some(collision => collision.replaceable)
            ? [{ id: 'replace', label: 'Замінити наявні', tone: 'danger' as const }]
            : []),
        ],
        cancelLabel: 'Скасувати весь імпорт',
      });
      if (choice === null) {
        dependencies.setStorageNotice('Імпорт скасовано. Жодного файла не створено.');
        return;
      }
      collisionChoice = choice as typeof collisionChoice;
    }
    const collisionByItem = new Map(collisions.map(collision => [collision.item, collision]));
    const reservedKeys = new Set(existingNodes.map(node => pathKey(node.path)));
    for (const item of active) {
      if (!collisionByItem.has(item)) reservedKeys.add(pathKey(item.path));
    }
    const uniqueKeepBothPath = (item: PreparedImport): string | null => {
      const parts = splitWorkspaceRenameName(item.name, 'file');
      if (parts.wholeNameProtected) return null;
      for (let suffix = 2; suffix < 1000; suffix += 1) {
        try {
          const name = dependencies.validateName(`${parts.baseName} (${suffix})${parts.suffix}`);
          const path = item.folderPath ? `${item.folderPath}/${name}` : name;
          if (classifySensitiveWorkspacePath(path) && !item.reason) return null;
          if (!reservedKeys.has(pathKey(path))) {
            reservedKeys.add(pathKey(path));
            return path;
          }
        } catch {
          return null;
        }
      }
      return null;
    };

    const ensuredFolders = new Set(existingNodes.filter(node => node.kind === 'folder').map(node => node.path));
    const ensureFolder = async (folderPath: string): Promise<void> => {
      if (!folderPath || ensuredFolders.has(folderPath)) return;
      let current = '';
      for (const segment of folderPath.split('/')) {
        const parent = current;
        current = current ? `${current}/${segment}` : segment;
        if (ensuredFolders.has(current)) continue;
        await dependencies.createFolder(context.activeRepositoryId, parent, segment);
        ensuredFolders.add(current);
      }
    };

    let opened: { kind: 'binary'; document: BinaryDocumentRecord }
      | { kind: 'note'; document: DocumentRecord } | null = null;
    for (const item of active) {
      const collision = collisionByItem.get(item);
      try {
        if (collision && collisionChoice === 'skip') {
          report.push({ sourcePath: item.path, outcome: 'skipped', reason: collision.reason });
          continue;
        }
        if (collision && collisionChoice === 'replace' && !collision.replaceable) {
          report.push({
            sourcePath: item.path, outcome: 'skipped',
            reason: `${collision.reason}; заміна для цього файла недоступна`,
          });
          continue;
        }
        if (collision && collisionChoice === 'replace') {
          const existing = nodeByKey.get(pathKey(item.path));
          if (isImportedMarkdownName(item.name)) {
            const replaced = await dependencies.replaceWorkspaceNote!(
              context.activeRepositoryId,
              collision.existingPath,
              item.markdownContent!,
              existing?.documentVersion,
            );
            dependencies.onNoteImported?.(replaced.note, replaced.replacedBinaryId);
            report.push({
              sourcePath: item.path, destinationPath: collision.existingPath, outcome: 'replaced',
              reason: collision.reason,
            });
            opened = { kind: 'note', document: replaced.note };
            continue;
          }
          const replaced = await dependencies.replaceWorkspaceFile!(
            context.activeRepositoryId,
            collision.existingPath,
            item.file,
            item.file.type || 'application/octet-stream',
            existing?.documentUpdatedAt,
          );
          dependencies.setBinaryDocuments(current => ({ ...current, [replaced.id]: replaced }));
          dependencies.setBinaryUiState(current => ({ ...current, [replaced.id]: initialBinaryUiState() }));
          report.push({
            sourcePath: item.path, destinationPath: collision.existingPath, outcome: 'replaced',
          });
          opened = { kind: 'binary', document: replaced };
          continue;
        }
        let destinationPath = item.path;
        let outcome: ImportOutcome = 'imported';
        if (collision && collisionChoice === 'keep-both') {
          const unique = collision.keepBoth ? uniqueKeepBothPath(item) : null;
          if (!unique) {
            report.push({
              sourcePath: item.path, outcome: 'skipped',
              reason: `${collision.reason}; безпечну другу назву для цього файла не підібрати`,
            });
            continue;
          }
          destinationPath = unique;
          outcome = 'kept-both';
        }
        await ensureFolder(item.folderPath);
        const now = Date.now();
        if (isImportedMarkdownName(item.name)) {
          const note: DocumentRecord = {
            id: crypto.randomUUID(),
            repositoryId: context.activeRepositoryId,
            title: workspacePathName(destinationPath).replace(/\.md$/i, ''),
            path: destinationPath,
            content: item.markdownContent!,
            syncState: 'local',
            createdAt: now,
            updatedAt: now,
          };
          const stored = await dependencies.createNoteDocument!(note, destinationPath);
          dependencies.onNoteImported?.(stored);
          report.push({ sourcePath: item.path, destinationPath, outcome, reason: collision?.reason });
          opened = { kind: 'note', document: stored };
          continue;
        }
        const document: BinaryDocumentRecord = {
          id: crypto.randomUUID(),
          repositoryId: context.activeRepositoryId,
          title: workspacePathName(destinationPath),
          path: destinationPath,
          content: item.file,
          mediaType: item.file.type || 'application/octet-stream',
          size: item.file.size,
          syncState: 'local',
          createdAt: now,
          updatedAt: now,
        };
        await dependencies.createBinaryDocument(document, destinationPath);
        const stored = await dependencies.readBinaryDocument(document.id);
        dependencies.setBinaryDocuments(current => ({ ...current, [document.id]: stored }));
        dependencies.setBinaryUiState(current => ({ ...current, [document.id]: initialBinaryUiState() }));
        report.push({ sourcePath: item.path, destinationPath, outcome, reason: collision?.reason });
        opened = { kind: 'binary', document: stored };
      } catch (error) {
        report.push({
          sourcePath: item.path,
          outcome: 'failed',
          reason: error instanceof Error ? error.message : 'невідома помилка',
        });
      }
    }

    await dependencies.refreshFileNodes();
    dependencies.setStorageError(null);
    if (options.openSingle && opened && report.length === 1 && report[0].outcome !== 'skipped') {
      dependencies.openTab(opened.kind === 'note'
        ? noteTab(opened.document, context.selectedBranch ?? context.defaultBranch ?? 'main')
        : binaryTab(opened.document, context.selectedBranch ?? context.defaultBranch ?? 'main'));
      dependencies.persistWorkspace();
    }
    const counts = {
      imported: report.filter(entry => entry.outcome === 'imported').length,
      replaced: report.filter(entry => entry.outcome === 'replaced').length,
      kept: report.filter(entry => entry.outcome === 'kept-both').length,
      skipped: report.filter(entry => entry.outcome === 'skipped').length,
      failed: report.filter(entry => entry.outcome === 'failed').length,
    };
    const summary = `Імпортовано файлів: ${counts.imported}.`
      + (counts.replaced ? ` Замінено: ${counts.replaced}.` : '')
      + (counts.kept ? ` Залишено обидва: ${counts.kept}.` : '')
      + (counts.skipped ? ` Пропущено: ${counts.skipped}.` : '')
      + (counts.failed ? ` Не вдалося: ${counts.failed}.` : '');
    const sensitiveNote = context.activeRepositoryId === dependencies.localRepositoryId
      && active.some(item => item.reason)
      ? ' Схоже на секрети імпортовано лише в цей браузер; на GitHub вони не надсилаються.'
      : '';
    if (options.showReportDialog) {
      await dependencies.requestChoice({
        title: 'Результат імпорту',
        message: `Цільова папка: ${targetFolderPath || 'корінь робочого простору'}. ${summary}${sensitiveNote}`,
        details: reportLines(report).join('\n') || 'Файлів для імпорту не було.',
        warning: counts.failed > 0,
        choices: [{ id: 'ok', label: 'Зрозуміло', tone: 'primary', autofocus: true }],
        cancelLabel: 'Закрити',
      });
    } else {
      dependencies.setStorageNotice(`${summary} ${reportLines(report).join(' ')}${sensitiveNote}`);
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
      const targetFolder = context.selectedFolderPath
        || (context.activeRepositoryId === dependencies.localRepositoryId ? 'Documents' : '');
      await importBatch(
        [{ file, relativePath: name }],
        targetFolder,
        { openSingle: true, showReportDialog: false },
      );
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
    await importBatch(files, targetFolderPath, { openSingle: false, showReportDialog: true });
  };

  return { createOfficeDocument, importBinaryDocument, importExternalFiles, saveBinaryDocument, deleteActiveBinaryDocument };
}
