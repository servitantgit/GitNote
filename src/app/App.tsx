import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorState } from '@codemirror/state';
import type { DocumentScrollPosition } from '../modules/editor/navigation/scroll-position';
import { GitBranch, Paperclip, Search, Settings, CircleHelp, FolderPlus, Upload, PanelLeftClose, PanelLeftOpen, Trash2, X, LockKeyhole, LockKeyholeOpen, FilePlus2, Plus, Copy, RotateCcw, Save, Files, History, LogOut, UserRound } from 'lucide-react';
import { WorkspaceCreateMenu } from '../modules/workspace/WorkspaceCreateMenu';
import { createOfficeDocumentBlob, type OfficeDocumentKind } from '../modules/documents/create-office-document';
import { EditorWorkspace } from '../modules/editor/EditorWorkspace';
import { findBacklinks } from '../modules/editor/backlinks';
import type { EditorMode } from '../modules/editor/types';
import type { SearchMatchRange } from '../modules/search/search-query';
import { database, settingsStore, workspaceStore } from '../infrastructure/storage/database';
import { DEFAULT_PREFERENCES, type AppPreferences } from '../modules/settings/preferences';
import { SettingsDialog } from '../modules/settings/SettingsDialog';
import { HelpDialog } from '../modules/help/HelpDialog';
import { WorkspaceActionDialog, type WorkspaceActionDialogRequest, type WorkspaceActionDialogResult } from '../modules/workspace/WorkspaceActionDialog';
import type { BinaryDocumentRecord, DocumentRecord } from '../core/domain/document-source';
import { createRemoteRepositoryManifest } from '../core/domain/remote-manifest';
import { binaryDocumentSource, documentSource } from '../infrastructure/storage/local-document-source';
import { applyRemoteWorkspaceRefresh, workspaceFileSystem } from '../infrastructure/storage/local-workspace-file-system';
import { resolveRemoteWorkspaceConflict } from '../infrastructure/storage/remote-workspace-conflicts';
import { resolveLocalWorkspaceImage } from '../infrastructure/storage/local-workspace-image-resolver';
import { downloadRemoteWorkspaceImage } from '../infrastructure/github/remote-workspace-image-resolver';
import { isWorkspaceSystemFile, parentWorkspacePath, resolveWorkspaceLinkPath, validateWorkspaceName, workspacePathName, type WorkspaceFileNode } from '../core/domain/workspace-file-system';
import { WorkspaceFileTree } from '../modules/workspace/WorkspaceFileTree';
import { WorkspaceBranchPicker } from '../modules/workspace/WorkspaceBranchPicker';
import { WorkingTreePanel } from '../modules/workspace/WorkingTreePanel';
import { CommitHistoryDialog } from '../modules/workspace/CommitHistoryDialog';
import { readWorkingTree } from '../infrastructure/storage/local-working-tree';
import { inspectRemoteRepository } from '../infrastructure/github/remote-repository-inspection';
import type { WorkingTreeChange } from '../core/domain/working-tree';
import type { RemoteConflictResolution, RemoteRepositoryChange, RemoteRepositoryInspection } from '../core/domain/remote-repository';
import { getImportableDocumentExtensions, canImportDocument, resolveDocumentOpenTarget } from '../core/domain/document-opening';
import { DocumentActions } from '../modules/documents/DocumentActions';
import { NoteAttachmentsDialog } from '../modules/attachments/NoteAttachmentsDialog';
import { noteAttachmentStore } from '../infrastructure/storage/local-note-attachment-store';
import { compressImage } from '../modules/attachments/image-compress';
import { downloadDocument } from '../modules/documents/document-download';
import { printMarkdownDocument } from '../modules/documents/markdown-print';
import { githubBranchWorkspaceId, WorkspaceManager, workspaceTabDocumentId, workspaceTabDocumentType, type WorkspaceSnapshot } from '../core/domain/workspace';
import { GitHubConnectionDialog, type GitHubRepositorySelection } from '../modules/github/GitHubConnectionDialog';
import { GitHubApiError, GitHubClient, GitHubConflictError, GitHubRateLimitError, type GitHubUser } from '../infrastructure/github/github-client';
import { createGitHubRepositoryManifest, downloadGitHubRepositoryFile, downloadGitHubRepositoryFiles, readGitHubRepositoryManifest } from '../infrastructure/github/github-repository-loader';
import { cacheRemoteWorkspaceFile } from '../infrastructure/storage/local-workspace-file-system';
import { persistRemoteManifestWorkspace, remoteManifestStore } from '../infrastructure/storage/remote-manifest-store';
import { commitWorkingTree, commitWorkspaceDocument } from '../infrastructure/github/commit-working-tree';
import { announceGitNotesLogout, clearGitHubAccessToken, GITHUB_REPOSITORY_PICKER_PENDING_KEY, readGitHubAccessToken } from '../infrastructure/github/github-session';
import { clearGitNotesBrowserData } from '../infrastructure/storage/logout-cleanup';
import './app.css';

const SearchDialog = lazy(() => import('../modules/search/SearchDialog').then(module => ({ default: module.SearchDialog })));

const LOCAL_REPOSITORY_ID = 'local-workspace';
const LOCAL_REPOSITORY = { id: LOCAL_REPOSITORY_ID, owner: 'local', name: 'Локальний робочий простір', defaultBranch: 'main', selectedBranch: 'main', isPrivate: undefined };
const INITIAL_CONTENT = '# Моя перша нотатка\n\nGitNotes — робочий простір для нотаток і документів із Git-контролем версій.\n\n- Source: редагування Markdown\n- Live: Source і Preview поруч із синхронізованою прокруткою\n- Preview: режим читання';

async function listWorkspaceTree(repositoryId: string, parentPath = ''): Promise<WorkspaceFileNode[]> {
  const children = await workspaceFileSystem.list(repositoryId, parentPath);
  const nested = await Promise.all(children.filter(node => node.kind === 'folder').map(node => listWorkspaceTree(repositoryId, node.path)));
  return [...children, ...nested.flat()];
}

async function ensureWorkspaceFolder(repositoryId: string, name: string): Promise<void> {
  const nodes = await workspaceFileSystem.list(repositoryId);
  if (nodes.some(node => node.kind === 'folder' && node.name === name)) return;
  try {
    await workspaceFileSystem.createFolder(repositoryId, '', name);
  } catch (error) {
    const refreshed = await workspaceFileSystem.list(repositoryId);
    if (!refreshed.some(node => node.kind === 'folder' && node.name === name)) throw error;
  }
}

function isPathWithin(path: string, parentPath: string): boolean {
  return path === parentPath || path.startsWith(parentPath + '/');
}

function formatFileSize(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function buildPathChanges(nodes: WorkspaceFileNode[], previousPath: string, nextPath: string): Map<string, string> {
  return new Map(nodes
    .filter(node => isPathWithin(node.path, previousPath))
    .map(node => [node.path, nextPath + node.path.slice(previousPath.length)]));
}

const OfficeDocumentViewer = lazy(() => import('../modules/documents/OfficeDocumentViewer').then(module => ({ default: module.OfficeDocumentViewer })));
const HtmlDocumentViewer = lazy(() => import('../modules/documents/html/HtmlDocumentViewer').then(module => ({ default: module.HtmlDocumentViewer })));
const PdfDocumentViewer = lazy(() => import('../modules/documents/PdfDocumentViewer').then(module => ({ default: module.PdfDocumentViewer })));
const ImageDocumentViewer = lazy(() => import('../modules/documents/ImageDocumentViewer').then(module => ({ default: module.ImageDocumentViewer })));
const IMPORT_ACCEPT = getImportableDocumentExtensions().map(extension => `.${extension}`).join(',');

type SaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

function makeNote(title = 'Без назви', content = '', parentPath = '', repositoryId = LOCAL_REPOSITORY_ID): DocumentRecord {
  const now = Date.now();
  const id = crypto.randomUUID();
  return { id, repositoryId, title, content, path: parentPath ? `${parentPath}/${id}.md` : `${id}.md`, syncState: 'local', createdAt: now, updatedAt: now };
}

function tabForNote(note: DocumentRecord, branch = 'main') {
  return { id: `note:${note.id}`, repositoryId: note.repositoryId, branch, documentType: 'note' as const, documentId: note.id, noteId: note.id, title: note.title || 'Без назви', openedAt: Date.now() };
}

function tabForBinary(document: Pick<BinaryDocumentRecord, 'id' | 'repositoryId' | 'title'>, branch = 'main') {
  return { id: `binary:${document.id}`, repositoryId: document.repositoryId, branch, documentType: 'binary' as const, documentId: document.id, title: document.title, openedAt: Date.now() };
}

export function App() {
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [mode, setMode] = useState<EditorMode>(DEFAULT_PREFERENCES.defaultMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [githubConnectionOpen, setGithubConnectionOpen] = useState(false);
  const [logoutInProgress, setLogoutInProgress] = useState(false);
  const [githubUser, setGitHubUser] = useState<GitHubUser | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [workspaceDialog, setWorkspaceDialog] = useState<WorkspaceActionDialogRequest | null>(null);
  const [attachmentsNoteId, setAttachmentsNoteId] = useState<string | null>(null);
  const [notes, setNotes] = useState<DocumentRecord[]>([]);
  const [fileNodes, setFileNodes] = useState<WorkspaceFileNode[]>([]);
  const [workingTreeChanges, setWorkingTreeChanges] = useState<import('../core/domain/working-tree').WorkingTreeChange[]>([]);
  const [workingTreeLoading, setWorkingTreeLoading] = useState(false);
  const [workingTreeError, setWorkingTreeError] = useState<string | null>(null);
  const [workingTreeCommitting, setWorkingTreeCommitting] = useState(false);
  const [workingTreeNotice, setWorkingTreeNotice] = useState<string | null>(null);
  const [remoteInspection, setRemoteInspection] = useState<RemoteRepositoryInspection | null>(null);
  const [remoteChecking, setRemoteChecking] = useState(false);
  const [resolvingRemoteChangeId, setResolvingRemoteChangeId] = useState<string | null>(null);
  const [remoteCheckError, setRemoteCheckError] = useState<string | null>(null);
  const [selectedFolderPath, setSelectedFolderPath] = useState('');
  const [binaryDocumentRecords, setBinaryDocumentRecords] = useState<Record<string, BinaryDocumentRecord>>({});
  const [binaryUiState, setBinaryUiState] = useState<Record<string, { dirty: boolean; saveState: SaveState; printRequest: number; downloadRequest: number }>>({});
  const [binarySaveRequests, setBinarySaveRequests] = useState<Record<string, number>>({});
  const pendingBinaryGitHubSaveRef = useRef(new Set<string>());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const githubPickerAutoOpenHandledRef = useRef(false);
  const activeTabElementRef = useRef<HTMLDivElement | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem('gitnotes-sidebar-width'));
    return Number.isFinite(stored) && stored >= 220 && stored <= 420 ? stored : 260;
  });
  const sidebarResizeStartRef = useRef<{ pointerX: number; width: number } | null>(null);
  const [sidebarView, setSidebarView] = useState<'files' | 'git' | 'history'>('files');
  const [commitHistoryRefreshKey, setCommitHistoryRefreshKey] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchNavigation, setSearchNavigation] = useState<{ id: number; documentId: string; ranges: SearchMatchRange[] } | null>(null);
  const searchNavigationSequenceRef = useRef(0);
  const [saveState, setSaveState] = useState<SaveState>('loading');
  const [storageError, setStorageError] = useState<string | null>(null);
  const managerRef = useRef<WorkspaceManager | null>(null);
  const logoutInProgressRef = useRef(false);
  const saveSequence = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const dirtyNoteIds = useRef(new Set<string>());
  const dirtyTitleNoteIds = useRef(new Set<string>());
  const activeNoteIdRef = useRef<string | null>(null);
  const editorStatesRef = useRef(new Map<string, EditorState>());
  const scrollPositionsRef = useRef(new Map<string, DocumentScrollPosition>());
  const workspaceDialogResolverRef = useRef<((result: WorkspaceActionDialogResult) => void) | null>(null);
  const workspaceDialogSequenceRef = useRef(0);
  const refreshRemoteDocumentRef = useRef<((documentId: string, documentType: 'note' | 'binary', repositoryId: string, branch: string, sequence: number, preferredChoice?: 'local' | 'remote') => Promise<void>) | null>(null);
  const remoteOpenSequenceRef = useRef(0);
  const remoteFileOpenSequenceRef = useRef(0);
  const remoteFileOpeningRef = useRef(new Set<string>());
  const [remoteFileLoadingPaths, setRemoteFileLoadingPaths] = useState<Set<string>>(() => new Set());
  const startupRemoteTabRef = useRef<string | null>(null);
  const notesRef = useRef<DocumentRecord[]>([]);

  const updatePreferences = useCallback((next: AppPreferences) => {
    const value = next.rememberSidebarState && !preferences.rememberSidebarState ? { ...next, sidebarOpen } : next;
    setPreferences(value);
    if (value.defaultMode !== preferences.defaultMode) setMode(value.defaultMode);
    void settingsStore.save(value).catch(error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти налаштування.'));
  }, [preferences, sidebarOpen]);

  useEffect(() => {
    window.localStorage.setItem('gitnotes-sidebar-width', String(sidebarWidth));
  }, [sidebarWidth]);

  const toggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    if (preferences.rememberSidebarState) updatePreferences({ ...preferences, sidebarOpen: next });
  };

  useEffect(() => {
    const token = readGitHubAccessToken();
    if (!token) {
      setGitHubUser(null);
      return;
    }
    let cancelled = false;
    void new GitHubClient(token).getAuthenticatedUser()
      .then(user => { if (!cancelled) setGitHubUser(user); })
      .catch(() => { if (!cancelled) setGitHubUser(null); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (settingsOpen || helpOpen) return;
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (settingsOpen || helpOpen) return;
      if (event.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [accountMenuOpen, settingsOpen, helpOpen]);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const theme = preferences.theme === 'system'
        ? (media.matches ? 'dark' : 'light')
        : preferences.theme;
      root.dataset.theme = theme;
    };
    applyTheme();
    if (preferences.theme !== 'system') return;
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [preferences.theme]);

  const activeTab = useMemo(
    () => workspace?.tabs.find(tab => tab.id === workspace.activeTabId) ?? null,
    [workspace],
  );
  const activeRepositoryId = workspace?.activeRepositoryId ?? LOCAL_REPOSITORY_ID;
  const activeRepository = workspace?.repositories.find(repository => repository.id === activeRepositoryId) ?? LOCAL_REPOSITORY;
  useEffect(() => {
    activeTabElementRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [workspace?.activeTabId]);
  const activeNote = useMemo(
    () => activeTab && workspaceTabDocumentType(activeTab) === 'note'
      ? notes.find(note => note.id === workspaceTabDocumentId(activeTab)) ?? null
      : null,
    [notes, activeTab],
  );
  const activeBacklinks = useMemo(() => activeNote ? findBacklinks(notes, activeNote) : [], [activeNote, notes]);
  const workspaceLinkSuggestions = useMemo(() => {
    const noteTitles = new Map(notes.map(note => [note.id, note.title.trim()]));
    return fileNodes.filter(node => node.kind === 'file' && !isWorkspaceSystemFile(node.name)).map(node => ({
      path: node.path,
      title: (node.documentId && noteTitles.get(node.documentId)) || node.name,
    }));
  }, [fileNodes, notes]);
  const activeBinaryDocument = activeTab && workspaceTabDocumentType(activeTab) === 'binary'
    ? binaryDocumentRecords[workspaceTabDocumentId(activeTab)] ?? null
    : null;
  const activeBinaryUi = activeBinaryDocument
    ? binaryUiState[activeBinaryDocument.id] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 }
    : null;
  const fileChangeStatusByPath = useMemo(() => {
    const statuses: Record<string, 'M' | 'A'> = {};
    for (const change of workingTreeChanges) {
      if (change.kind === 'added') statuses[change.path] = 'A';
      else if (change.kind === 'modified' || change.kind === 'renamed') statuses[change.path] = 'M';
    }
    for (const note of notes) {
      if (
        note.repositoryId === activeRepositoryId
        && note.path
        && (note.syncState === 'dirty' || dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id))
      ) {
        statuses[note.path] = 'M';
      }
    }
    for (const document of Object.values(binaryDocumentRecords)) {
      if (document.repositoryId === activeRepositoryId && document.path && binaryUiState[document.id]?.dirty) {
        statuses[document.path] = 'M';
      }
    }
    return statuses;
  }, [activeRepositoryId, binaryDocumentRecords, binaryUiState, notes, workingTreeChanges]);
  activeNoteIdRef.current = activeNote?.id ?? null;
  notesRef.current = notes;

  const persistWorkspace = useCallback((manager: WorkspaceManager) => {
    if (logoutInProgressRef.current) return;
    const snapshot = manager.getSnapshot();
    setWorkspace(snapshot);
    void workspaceStore.save(snapshot).catch(error => {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти стан робочого простору.');
    });
  }, []);

  useEffect(() => {
    if (activeRepository.id === LOCAL_REPOSITORY_ID || typeof activeRepository.isPrivate === 'boolean') return;
    const token = readGitHubAccessToken();
    if (!token) return;
    let cancelled = false;
    void new GitHubClient(token, activeRepository.owner, activeRepository.name).getRepository()
      .then(repository => {
        if (cancelled) return;
        const manager = managerRef.current;
        const current = manager?.getSnapshot().repositories.find(item => item.id === activeRepository.id);
        if (manager && current) {
          manager.registerRepository({ ...current, isPrivate: repository.private });
          persistWorkspace(manager);
        }
      })
      .catch(() => { /* Keep visibility unknown when GitHub metadata is unavailable. */ });
    return () => { cancelled = true; };
  }, [activeRepository.id, activeRepository.isPrivate, activeRepository.name, activeRepository.owner, persistWorkspace]);


  const refreshFileNodes = useCallback(async (repositoryId = activeRepositoryId) => {
    setFileNodes(await listWorkspaceTree(repositoryId));
  }, [activeRepositoryId]);

  useEffect(() => {
    remoteFileOpenSequenceRef.current += 1;
  }, [activeRepositoryId]);

  useEffect(() => {
    if (activeRepositoryId === LOCAL_REPOSITORY_ID) {
      setWorkingTreeChanges([]);
      setWorkingTreeError(null);
      setWorkingTreeLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setWorkingTreeLoading(true);
      void readWorkingTree(activeRepositoryId, notes)
        .then(changes => {
          if (cancelled) return;
          setWorkingTreeChanges(changes);
          setWorkingTreeError(null);
        })
        .catch(error => {
          if (cancelled) return;
          setWorkingTreeError(error instanceof Error ? error.message : 'Не вдалося прочитати локальні зміни.');
        })
        .finally(() => { if (!cancelled) setWorkingTreeLoading(false); });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [activeRepositoryId, notes, fileNodes, binaryDocumentRecords, binaryUiState]);

  useEffect(() => {
    setRemoteInspection(null);
    setRemoteCheckError(null);
  }, [activeRepositoryId]);

  const requestWorkspacePrompt = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'prompt' }>, 'id' | 'type'>) => new Promise<string | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(typeof result === 'string' ? result : null);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'prompt' });
  }), []);

  const requestWorkspaceConfirmation = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'confirm' }>, 'id' | 'type'>) => new Promise<boolean>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(result === true);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'confirm' });
  }), []);

  const requestWorkspaceVersionChoice = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'version-choice' }>, 'id' | 'type'>) => new Promise<'local' | 'remote' | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(result === 'local' || result === 'remote' ? result : null);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'version-choice' });
  }), []);

  const resolveWorkspaceDialog = useCallback((result: WorkspaceActionDialogResult) => {
    const resolve = workspaceDialogResolverRef.current;
    workspaceDialogResolverRef.current = null;
    setWorkspaceDialog(null);
    resolve?.(result);
  }, []);

  const logout = useCallback(async () => {
    if (logoutInProgressRef.current) return;

    const binarySaveInProgress = Object.values(binaryUiState).some(state => state.saveState === 'saving');
    if (saveState === 'saving' || binarySaveInProgress || workingTreeCommitting || remoteChecking
      || remoteFileLoadingPaths.size > 0 || githubConnectionOpen) {
      setStorageError('Спочатку дочекайтеся завершення поточної операції, а потім вийдіть з акаунта.');
      return;
    }

    try {
      const binaryMetas = await binaryDocumentSource.list();
      const repositoryIds = new Set<string>([
        LOCAL_REPOSITORY_ID,
        ...(workspace?.repositories.map(repository => repository.id) ?? []),
        ...notes.map(note => note.repositoryId),
        ...binaryMetas.map(document => document.repositoryId),
      ]);
      const changesByRepository = await Promise.all(
        [...repositoryIds].map(repositoryId => readWorkingTree(repositoryId, notes)),
      );
      const unsavedDocumentIds = new Set(
        changesByRepository.flatMap(changes => changes.map(change => change.documentId).filter((id): id is string => Boolean(id))),
      );
      for (const [id, state] of Object.entries(binaryUiState)) {
        if (state.dirty || state.saveState === 'error') unsavedDocumentIds.add(id);
      }
      const attachmentCount = await database.noteAttachments.count();
      const unsavedDocumentCount = unsavedDocumentIds.size;
      const hasUnsavedData = unsavedDocumentCount > 0 || attachmentCount > 0;
      const details = [
        unsavedDocumentCount ? 'Документів і файлових змін, не збережених у GitHub: ' + unsavedDocumentCount + '.' : '',
        attachmentCount ? 'Вкладень, які зараз зберігаються лише в браузері: ' + attachmentCount + '.' : '',
        'Після підтвердження буде очищено локальні документи, Blobs, індекси, manifests, Git-базові версії та стан робочого простору. Вміст репозиторіїв GitHub не змінюється.',
      ].filter(Boolean).join('\n\n');
      const confirmed = await requestWorkspaceConfirmation({
        title: 'Вийти з акаунта?',
        message: hasUnsavedData
          ? 'Є локальні дані, які ще не збережені в GitHub. Якщо продовжити, їх буде видалено з цього браузера.'
          : 'Завершити сеанс і очистити локальний кеш GitNotes?',
        details,
        confirmLabel: 'Вийти й очистити дані',
        danger: true,
        warning: true,
      });
      if (!confirmed) return;

      logoutInProgressRef.current = true;
      setLogoutInProgress(true);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      saveSequence.current += 1;
      remoteOpenSequenceRef.current += 1;
      remoteFileOpenSequenceRef.current += 1;

      announceGitNotesLogout();
      await clearGitNotesBrowserData();
      clearGitHubAccessToken();
      database.close();
      window.location.replace('/');
    } catch (error) {
      logoutInProgressRef.current = false;
      setLogoutInProgress(false);
      setStorageError('Не вдалося безпечно завершити вихід. Повторіть спробу. ' + (error instanceof Error ? error.message : String(error)));
    }
  }, [binaryUiState, githubConnectionOpen, notes, remoteChecking, remoteFileLoadingPaths, requestWorkspaceConfirmation, saveState, workingTreeCommitting, workspace]);

  const openNote = useCallback((note: DocumentRecord) => {
    remoteFileOpenSequenceRef.current += 1;
    const manager = managerRef.current;
    if (!manager) return;
    const snapshot = manager.getSnapshot();
    const repository = snapshot.repositories.find(item => item.id === note.repositoryId);
    const existing = snapshot.tabs.find(tab => workspaceTabDocumentType(tab) === 'note' && workspaceTabDocumentId(tab) === note.id);
    const branch = existing?.branch ?? repository?.selectedBranch ?? repository?.defaultBranch ?? 'main';
    manager.openTab(tabForNote(note, branch));
    persistWorkspace(manager);
    const sequence = ++remoteOpenSequenceRef.current;
    startupRemoteTabRef.current = `note:${note.id}:${branch}`;
    void refreshRemoteDocumentRef.current?.(note.id, 'note', note.repositoryId, branch, sequence);
  }, [persistWorkspace]);

  const openBacklink = useCallback((noteId: string) => {
    const note = notes.find(item => item.id === noteId);
    if (note) openNote(note);
  }, [notes, openNote]);

  useEffect(() => {
    let cancelled = false;
    async function loadWorkspace() {
      try {
        await Promise.all(['Notes', 'Documents'].map(name => ensureWorkspaceFolder(LOCAL_REPOSITORY_ID, name)));
        const [documentMetas, savedWorkspace, binaryMetas, loadedPreferences] = await Promise.all([
          documentSource.list(), workspaceStore.get(), binaryDocumentSource.list(), settingsStore.get(),
        ]);
        setPreferences(loadedPreferences);
        setMode(loadedPreferences.defaultMode);
        setSidebarOpen(loadedPreferences.rememberSidebarState ? loadedPreferences.sidebarOpen : true);
        const workspaceToRestore = loadedPreferences.restoreTabs ? savedWorkspace
          : savedWorkspace ? { ...savedWorkspace, tabs: [], activeTabId: null } : undefined;
        let storedNotes = await Promise.all(documentMetas.map(async meta => ({
          ...meta,
          ...await documentSource.read(meta.id),
        })));
        if (cancelled) return;

        let nextNotes = storedNotes;
        if (nextNotes.length === 0) {
          const welcomeNote = makeNote('Моя перша нотатка', INITIAL_CONTENT);
          await workspaceFileSystem.createDocument(welcomeNote, welcomeNote.path!);
          nextNotes = [welcomeNote];
        }

        const manager = new WorkspaceManager(workspaceToRestore ?? undefined);
        if (!manager.getSnapshot().repositories.some(repository => repository.id === LOCAL_REPOSITORY_ID)) {
          manager.registerRepository(LOCAL_REPOSITORY);
        }

        const validNoteIds = new Set(nextNotes.map(note => note.id));
        const validBinaryIds = new Set(binaryMetas.map(document => document.id));
        for (const tab of manager.getSnapshot().tabs) {
          if (tab.repositoryId !== LOCAL_REPOSITORY_ID) continue;
          const documentId = workspaceTabDocumentId(tab);
          const valid = workspaceTabDocumentType(tab) === 'note' ? validNoteIds.has(documentId) : validBinaryIds.has(documentId);
          if (!valid) manager.closeTab(tab.id);
        }
        const current = manager.getSnapshot();
        const activeExists = current.tabs.some(tab => tab.id === current.activeTabId);
        if (!activeExists && !savedWorkspace && nextNotes[0]) manager.openTab(tabForNote(nextNotes[0]));
        const openedBinary = await Promise.all(current.tabs.filter(tab => workspaceTabDocumentType(tab) === 'binary')
          .map(tab => binaryDocumentSource.read(workspaceTabDocumentId(tab))));
        managerRef.current = manager;
        setNotes(nextNotes);
        setFileNodes(await listWorkspaceTree(manager.getSnapshot().activeRepositoryId ?? LOCAL_REPOSITORY_ID));
        setBinaryDocumentRecords(Object.fromEntries(openedBinary.map(document => [document.id, document])));
        setWorkspace(manager.getSnapshot());
        await workspaceStore.save(manager.getSnapshot());
        if (!cancelled) setSaveState('saved');
      } catch (error) {
        if (cancelled) return;
        setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити локальне сховище.');
        setSaveState('error');
      }
    }
    void loadWorkspace();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (githubPickerAutoOpenHandledRef.current || saveState !== 'saved' || !workspace) return;
    if (!readGitHubAccessToken()) {
      githubPickerAutoOpenHandledRef.current = true;
      return;
    }
    let pickerPending = false;
    try {
      pickerPending = window.sessionStorage.getItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY) === 'true';
      if (pickerPending) window.sessionStorage.removeItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY);
    } catch {
      // The OAuth session may remain usable even when session storage becomes unavailable.
    }
    githubPickerAutoOpenHandledRef.current = true;
    if (!pickerPending) return;
    const hasConnectedRepository = workspace.repositories.some(repository => repository.id !== LOCAL_REPOSITORY_ID);
    if (!hasConnectedRepository) setGithubConnectionOpen(true);
  }, [saveState, workspace]);

  useEffect(() => {
    if (saveState === 'loading') return;
    const pendingNotes = notes.filter(note => dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id));
    if (pendingNotes.length === 0) return;

    const sequence = ++saveSequence.current;
    setSaveState('pending');
    const timer = window.setTimeout(() => {
      saveTimer.current = null;
      setSaveState('saving');
      void Promise.all(pendingNotes.map(async note => {
        if (dirtyNoteIds.current.has(note.id)) {
          await documentSource.write(note.id, note.content, note.baseSha);
        }
        if (dirtyTitleNoteIds.current.has(note.id)) {
          await documentSource.rename(note.id, note.title);
        }
      }))
        .then(() => {
          if (saveSequence.current !== sequence) return;
          for (const savedNote of pendingNotes) {
            const currentNote = notes.find(note => note.id === savedNote.id);
            if (currentNote?.updatedAt === savedNote.updatedAt) {
              dirtyNoteIds.current.delete(savedNote.id);
              dirtyTitleNoteIds.current.delete(savedNote.id);
            }
          }
          setStorageError(null);
          setSaveState(dirtyNoteIds.current.size === 0 && dirtyTitleNoteIds.current.size === 0 ? 'saved' : 'pending');
        })
        .catch(error => {
          if (saveSequence.current === sequence) {
            setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти нотатку.');
            setSaveState('error');
          }
        });
    }, 350);
    saveTimer.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (saveTimer.current === timer) saveTimer.current = null;
    };
  }, [notes]);

  const updateActiveNote = useCallback((updates: Partial<Pick<DocumentRecord, 'title' | 'content'>>) => {
    if (!activeNote) return;
    if (updates.content !== undefined) dirtyNoteIds.current.add(activeNote.id);
    if (updates.title !== undefined) dirtyTitleNoteIds.current.add(activeNote.id);
    setNotes(current => current.map(note => note.id === activeNote.id
      ? { ...note, ...updates, syncState: note.syncState === 'conflict' ? 'conflict' : note.path ? 'dirty' : 'local', updatedAt: Date.now() }
      : note));
    if (updates.title !== undefined && managerRef.current) {
      const manager = managerRef.current;
      const tabId = `note:${activeNote.id}`;
      if (manager.getSnapshot().tabs.some(tab => tab.id === tabId)) {
        manager.updateTab(tabId, { title: updates.title || 'Без назви' });
        persistWorkspace(manager);
      }
    }
  }, [activeNote, persistWorkspace]);

  const createNote = useCallback(async () => {
    if (saveState === 'loading') return;
    const note = makeNote('Без назви', '', selectedFolderPath, activeRepositoryId);
    try {
      await workspaceFileSystem.createDocument(note, note.path!);
      setNotes(current => [note, ...current]);
      await refreshFileNodes();
      openNote(note);
      setMode('source');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося створити нотатку.');
    }
  }, [activeRepositoryId, openNote, refreshFileNodes, saveState, selectedFolderPath]);

  const createOfficeDocument = useCallback(async (kind: OfficeDocumentKind) => {
    if (saveState === 'loading') return;
    const definitions: Record<OfficeDocumentKind, { mediaType: string }> = {
      docx: { mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      xlsx: { mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      pptx: { mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    };
    try {
      const repositoryId = activeRepositoryId;
      const targetFolder = selectedFolderPath || (repositoryId === LOCAL_REPOSITORY_ID ? 'Documents' : '');
      const definition = definitions[kind];
      const existing = await workspaceFileSystem.list(repositoryId, targetFolder);
      const occupied = new Set(existing.map(node => node.name.toLocaleLowerCase()));
      const extension = '.' + kind;
      const stem = 'Без назви';
      let title = stem + extension;
      for (let suffix = 2; occupied.has(title.toLocaleLowerCase()); suffix += 1) title = stem + ' (' + suffix + ')' + extension;
      const content = await createOfficeDocumentBlob(kind);
      const now = Date.now();
      const document: BinaryDocumentRecord = {
        id: crypto.randomUUID(), repositoryId, title,
        path: targetFolder ? targetFolder + '/' + title : title,
        content, mediaType: content.type || definition.mediaType, size: content.size,
        syncState: 'local', createdAt: now, updatedAt: now,
      };
      await workspaceFileSystem.createBinaryDocument(document, document.path!);
      const stored = await binaryDocumentSource.read(document.id);
      await refreshFileNodes();
      setBinaryDocumentRecords(current => ({ ...current, [stored.id]: stored }));
      setBinaryUiState(current => ({ ...current, [stored.id]: { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 } }));
      const manager = managerRef.current;
      if (manager) { manager.openTab(tabForBinary(stored, activeRepository?.selectedBranch ?? activeRepository?.defaultBranch ?? 'main')); persistWorkspace(manager); }
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося створити Office-документ.');
    }
  }, [activeRepository, activeRepositoryId, persistWorkspace, refreshFileNodes, saveState, selectedFolderPath]);

  const createFolder = useCallback(async () => {
    const name = await requestWorkspacePrompt({ title: 'Створити папку', label: 'Назва папки', initialValue: '', confirmLabel: 'Створити' });
    if (!name) return;
    try {
      await workspaceFileSystem.createFolder(activeRepositoryId, selectedFolderPath, name);
      await refreshFileNodes();
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося створити папку.');
    }
  }, [activeRepositoryId, refreshFileNodes, requestWorkspacePrompt, selectedFolderPath]);

  const flushPendingNoteSaves = useCallback(async () => {
    if (saveState === 'saving') throw new Error('Дочекайтеся завершення поточного збереження.');
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const pending = notes.filter(note => dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id));
    if (pending.length === 0) return;
    setSaveState('saving');
    await Promise.all(pending.map(async note => {
      if (dirtyNoteIds.current.has(note.id)) await documentSource.write(note.id, note.content, note.baseSha);
      if (dirtyTitleNoteIds.current.has(note.id)) await documentSource.rename(note.id, note.title);
    }));
    for (const note of pending) {
      dirtyNoteIds.current.delete(note.id);
      dirtyTitleNoteIds.current.delete(note.id);
    }
    setSaveState('saved');
  }, [notes, saveState]);

  const refreshRemoteDocument = useCallback(async (
    documentId: string,
    documentType: 'note' | 'binary',
    repositoryId: string,
    branch: string,
    sequence: number,
    preferredChoice?: 'local' | 'remote',
  ) => {
    if (repositoryId === LOCAL_REPOSITORY_ID) return;
    try {
      const repository = workspace?.repositories.find(item => item.id === repositoryId);
      if (!repository) throw new Error('Репозиторій для цієї вкладки більше не підключений.');
      if (managerRef.current?.getSnapshot().activeRepositoryId !== repositoryId) return;
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const client = new GitHubClient(token, repository.owner, repository.name);
      const noteAtOpen = documentType === 'note' ? notesRef.current.find(note => note.id === documentId) : undefined;
      const binaryAtOpen = documentType === 'binary' ? binaryDocumentRecords[documentId] : undefined;
      const localDirtyAtOpen = documentType === 'note'
        ? Boolean(noteAtOpen && (noteAtOpen.syncState !== 'clean' || dirtyNoteIds.current.has(documentId) || dirtyTitleNoteIds.current.has(documentId)))
        : Boolean(binaryAtOpen && (binaryAtOpen.syncState !== 'clean' || binaryUiState[documentId]?.dirty));
      let record: DocumentRecord | BinaryDocumentRecord;
      if (documentType === 'note') {
        const meta = (await documentSource.list()).find(item => item.id === documentId);
        if (!meta) return;
        record = { ...meta, ...await documentSource.read(documentId) };
      } else {
        record = await binaryDocumentSource.read(documentId);
      }
      if (!record.path) return;

      const snapshot = await client.getRepositorySnapshot(branch);
      if (sequence !== remoteOpenSequenceRef.current) return;
      const baseline = await database.remoteFiles.where('documentId').equals(documentId).first();
      let remotePath = baseline?.path ?? record.path;
      let remoteFile = snapshot.files.find(file => file.path === remotePath);
      let previousPath: string | undefined;
      if (!remoteFile && baseline) {
        const basename = remotePath.split('/').at(-1);
        const sameName = snapshot.files.filter(file => file.path.split('/').at(-1) === basename);
        const sameSha = snapshot.files.filter(file => file.sha === baseline.sha);
        const movedFile = sameName.length === 1 ? sameName[0] : sameSha.length === 1 ? sameSha[0] : undefined;
        if (movedFile) {
          previousPath = remotePath;
          remotePath = movedFile.path;
          remoteFile = movedFile;
        } else if (sameName.length > 1 || sameSha.length > 1) {
          const candidates = [...new Set([...sameName, ...sameSha].map(file => file.path))].slice(0, 10);
          setStorageError(`Віддалений файл «${baseline.path}» переміщено, але відповідник неоднозначний: ${candidates.join(' | ')}`);
          return;
        }
      }
      const currentNote = documentType === 'note' ? notesRef.current.find(note => note.id === documentId) : undefined;
      const localDirty = record.syncState !== 'clean'
        || (currentNote ? dirtyNoteIds.current.has(documentId) || dirtyTitleNoteIds.current.has(documentId) : false)
        || (documentType === 'binary' && Boolean(binaryUiState[documentId]?.dirty));
      const baseSha = baseline?.sha ?? record.baseSha;
      const baseMode = baseline?.mode ?? record.baseMode;
      const remoteChanged = remoteFile
        ? remoteFile.path !== baseline?.path || remoteFile.sha !== baseSha || remoteFile.mode !== baseMode
        : Boolean(baseline || baseSha);
      const updateKnownHead = () => {
        const currentManager = managerRef.current;
        const currentRepository = currentManager?.getSnapshot().repositories.find(item => item.id === repositoryId);
        if (currentManager && currentRepository && currentRepository.lastKnownHead !== snapshot.headSha) {
          currentManager.registerRepository({ ...currentRepository, lastKnownHead: snapshot.headSha });
          persistWorkspace(currentManager);
        }
      };
      if (!remoteChanged && !localDirtyAtOpen && !localDirty && preferredChoice !== 'remote') { updateKnownHead(); return; }
      if (!remoteFile && !baseline && !baseSha) { updateKnownHead(); return; }

      const change: RemoteRepositoryChange = {
        id: `${remoteFile ? (baseline || baseSha ? 'modified' : 'added') : 'deleted'}:${remotePath}`,
        kind: remoteFile ? (baseline || baseSha ? 'modified' : 'added') : 'deleted',
        path: remoteFile?.path ?? remotePath,
        previousPath,
        baseSha,
        remoteSha: remoteFile?.sha,
        conflictsWithLocal: true,
      };
      const downloaded = remoteFile
        ? await downloadGitHubRepositoryFile(client, snapshot, remotePath)
        : null;
      if (sequence !== remoteOpenSequenceRef.current) return;

      let choice: 'local' | 'remote' = preferredChoice ?? 'remote';
      if (localDirtyAtOpen || localDirty) {
        const selected = preferredChoice ?? await requestWorkspaceVersionChoice({
          title: 'Є локальна та віддалена версії',
          message: `Файл «${record.path}» має локальні дані, які відрізняються від GitHub.`,
          details: 'Оберіть, яку версію відкрити. Автоматичного об’єднання вмісту не буде.',
          localLabel: 'Відкрити локальну',
          remoteLabel: remoteFile ? 'Відкрити з GitHub' : 'Прийняти видалення',
        });
        if (!selected) return;
        choice = selected;
      }
      if (sequence !== remoteOpenSequenceRef.current) return;

      const pendingNotes = notesRef.current.filter(note =>
        dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id),
      );
      if (pendingNotes.length) {
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
        saveSequence.current += 1;
        await Promise.all(pendingNotes.map(async note => {
          if (dirtyNoteIds.current.has(note.id)) await documentSource.write(note.id, note.content, note.baseSha);
          if (dirtyTitleNoteIds.current.has(note.id)) await documentSource.rename(note.id, note.title);
        }));
        for (const note of pendingNotes) {
          const latest = notesRef.current.find(item => item.id === note.id);
          if (latest?.updatedAt === note.updatedAt) {
            dirtyNoteIds.current.delete(note.id);
            dirtyTitleNoteIds.current.delete(note.id);
          }
        }
        setSaveState(dirtyNoteIds.current.size || dirtyTitleNoteIds.current.size ? 'saving' : 'saved');
        if (dirtyNoteIds.current.size || dirtyTitleNoteIds.current.size) setNotes(current => [...current]);
      }

      if (documentType === 'binary' && choice === 'local' && binaryUiState[documentId]?.dirty) {
        await resolveRemoteWorkspaceConflict(repositoryId, change, downloaded, 'keep-local');
        updateKnownHead();
        setStorageError(null);
        return;
      }

      const resolutionResult = await resolveRemoteWorkspaceConflict(
        repositoryId,
        change,
        downloaded,
        choice === 'remote' ? 'take-remote' : 'keep-local',
      );
      updateKnownHead();

      const changedIds = choice === 'remote'
        ? [...new Set([...resolutionResult.updatedDocumentIds, ...resolutionResult.createdDocumentIds])]
        : [documentId];
      const removedIds = new Set(resolutionResult.removedDocumentIds);
      if (choice === 'remote') {
        for (const id of changedIds) {
          editorStatesRef.current.delete(id);
          scrollPositionsRef.current.delete(id);
          dirtyNoteIds.current.delete(id);
          dirtyTitleNoteIds.current.delete(id);
        }
      }
      for (const id of removedIds) {
        editorStatesRef.current.delete(id);
        scrollPositionsRef.current.delete(id);
        dirtyNoteIds.current.delete(id);
        dirtyTitleNoteIds.current.delete(id);
        managerRef.current?.closeTab(`note:${id}`);
        managerRef.current?.closeTab(`binary:${id}`);
      }
      if (removedIds.size > 0) {
        const currentManager = managerRef.current;
        if (currentManager) persistWorkspace(currentManager);
      }
      const [noteMetas, binaryMetas] = await Promise.all([documentSource.list(), binaryDocumentSource.list()]);
      const refreshedNotes = await Promise.all(changedIds
        .filter(id => noteMetas.some(meta => meta.id === id))
        .map(async id => {
          const meta = noteMetas.find(item => item.id === id)!;
          return { ...meta, ...await documentSource.read(id) };
        }));
      const refreshedBinaries = await Promise.all(changedIds
        .filter(id => binaryMetas.some(meta => meta.id === id))
        .map(id => binaryDocumentSource.read(id)));
      setNotes(current => {
        const nextNotes = current.filter(note => !removedIds.has(note.id));
        for (const note of refreshedNotes) {
          const index = nextNotes.findIndex(item => item.id === note.id);
          if (index >= 0) nextNotes[index] = note;
          else nextNotes.push(note);
        }
        return nextNotes;
      });
      setBinaryDocumentRecords(current => {
        const nextRecords = { ...current };
        for (const id of removedIds) delete nextRecords[id];
        for (const document of refreshedBinaries) nextRecords[document.id] = document;
        return nextRecords;
      });
      if (choice === 'remote') {
        setBinaryUiState(current => {
          const nextState = { ...current };
          for (const id of removedIds) delete nextState[id];
          for (const document of refreshedBinaries) {
            nextState[document.id] = { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 };
          }
          return nextState;
        });
      }
      await refreshFileNodes(repositoryId);
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося перевірити версію файла на GitHub.');
    }
  }, [binaryUiState, persistWorkspace, refreshFileNodes, requestWorkspaceVersionChoice, workspace]);
  refreshRemoteDocumentRef.current = refreshRemoteDocument;

  const discardActiveDocument = useCallback(async (documentId: string, documentType: 'note' | 'binary') => {
    const snapshot = managerRef.current?.getSnapshot();
    const tab = snapshot?.tabs.find(item => workspaceTabDocumentId(item) === documentId);
    const repository = snapshot?.repositories.find(item => item.id === tab?.repositoryId);
    const record = documentType === 'note'
      ? notesRef.current.find(note => note.id === documentId)
      : binaryDocumentRecords[documentId];
    if (!snapshot || !tab || !repository || repository.id === LOCAL_REPOSITORY_ID || snapshot.activeRepositoryId !== repository.id || !record?.path || !record.baseSha) return;
    const hasLocalChanges = record.syncState !== 'clean'
      || (documentType === 'note'
        ? dirtyNoteIds.current.has(documentId) || dirtyTitleNoteIds.current.has(documentId)
        : Boolean(binaryUiState[documentId]?.dirty));
    if (!hasLocalChanges || workingTreeCommitting || saveState === 'saving') return;
    const confirmed = await requestWorkspaceConfirmation({
      title: 'Відкинути локальні зміни?',
      message: `Локальні зміни файла «${record.path}» буде відкинуто. Завантажити актуальну версію з GitHub?`,
      confirmLabel: 'Відкинути',
      danger: true,
    });
    if (!confirmed) return;
    const sequence = ++remoteOpenSequenceRef.current;
    await refreshRemoteDocumentRef.current?.(documentId, documentType, repository.id, tab.branch, sequence, 'remote');
  }, [binaryDocumentRecords, binaryUiState, requestWorkspaceConfirmation, saveState, workingTreeCommitting]);

  useEffect(() => {
    if (!workspace || saveState === 'loading' || !activeTab || activeTab.repositoryId === LOCAL_REPOSITORY_ID) return;
    const key = `${activeTab.id}:${activeTab.branch}`;
    if (startupRemoteTabRef.current === key) return;
    startupRemoteTabRef.current = key;
    const sequence = ++remoteOpenSequenceRef.current;
    void refreshRemoteDocument(
      workspaceTabDocumentId(activeTab),
      workspaceTabDocumentType(activeTab),
      activeTab.repositoryId,
      activeTab.branch,
      sequence,
    );
  }, [activeTab, refreshRemoteDocument, saveState, workspace]);

  const saveActiveDocumentToGitHub = useCallback(async (documentId: string, documentType: 'note' | 'binary') => {
    if (workingTreeCommitting) return;
    const manager = managerRef.current;
    const snapshot = manager?.getSnapshot();
    const tab = snapshot?.tabs.find(item => workspaceTabDocumentId(item) === documentId);
    const repository = snapshot?.repositories.find(item => item.id === tab?.repositoryId);
    if (!manager || !tab || !repository || repository.id === LOCAL_REPOSITORY_ID || snapshot?.activeRepositoryId !== repository.id) return;
    const token = readGitHubAccessToken();
    if (!token) {
      setStorageError('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      return;
    }
    setWorkingTreeCommitting(true);
    setStorageError(null);
    setWorkingTreeError(null);
    try {
      if (documentType === 'note') await flushPendingNoteSaves();
      const path = documentType === 'note'
        ? notesRef.current.find(note => note.id === documentId)?.path ?? documentId
        : binaryDocumentRecords[documentId]?.path ?? documentId;
      const result = await commitWorkspaceDocument(
        new GitHubClient(token, repository.owner, repository.name),
        repository.id,
        tab.branch,
        repository.lastKnownHead ?? '',
        documentId,
        `Update ${path}`,
      );
      if (!result) {
        setWorkingTreeNotice('Немає локальних змін для збереження на GitHub.');
        return;
      }
      if (documentType === 'note') {
        const meta = (await documentSource.list()).find(item => item.id === documentId);
        if (meta) {
          const refreshed = { ...meta, ...await documentSource.read(documentId) };
          setNotes(current => current.map(note => note.id === documentId ? refreshed : note));
        }
      } else {
        const refreshed = await binaryDocumentSource.read(documentId);
        setBinaryDocumentRecords(current => ({ ...current, [documentId]: refreshed }));
        setBinaryUiState(current => ({
          ...current,
          [documentId]: { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 },
        }));
      }
      manager.registerRepository({ ...repository, lastKnownHead: result.commit.sha });
      persistWorkspace(manager);
      setCommitHistoryRefreshKey(current => current + 1);
      setRemoteInspection(null);
      setRemoteCheckError(null);
      setWorkingTreeNotice(`Збережено на GitHub: ${result.commit.sha.slice(0, 7)}`);
      setWorkingTreeError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти файл на GitHub.');
    } finally {
      setWorkingTreeCommitting(false);
    }
  }, [binaryDocumentRecords, flushPendingNoteSaves, persistWorkspace, workingTreeCommitting]);

  const requestBinarySave = useCallback((documentId: string, publishToGitHub: boolean) => {
    const document = binaryDocumentRecords[documentId];
    if (!document || workingTreeCommitting) return;
    if (publishToGitHub && !binaryUiState[documentId]?.dirty) {
      void saveActiveDocumentToGitHub(documentId, 'binary');
      return;
    }
    if (publishToGitHub) pendingBinaryGitHubSaveRef.current.add(documentId);
    setBinaryUiState(current => ({ ...current, [documentId]: { ...(current[documentId] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 }), saveState: 'saving' } }));
    setBinarySaveRequests(current => ({ ...current, [documentId]: (current[documentId] ?? 0) + 1 }));
  }, [binaryDocumentRecords, binaryUiState, saveActiveDocumentToGitHub, workingTreeCommitting]);

  const refreshAfterRelocation = useCallback(async (pathChanges: Map<string, string>) => {
    const metadata = await documentSource.list();
    const refreshedNotes = await Promise.all(metadata.map(async meta => ({
      ...meta,
      ...await documentSource.read(meta.id),
    })));
    setNotes(refreshedNotes);
    const manager = managerRef.current;
    for (const document of Object.values(binaryDocumentRecords)) {
      const nextPath = document.path ? pathChanges.get(document.path) : undefined;
      if (nextPath && manager?.getSnapshot().tabs.some(tab => tab.id === `binary:${document.id}`)) {
        manager.updateTab(`binary:${document.id}`, { title: workspacePathName(nextPath) });
      }
    }
    setBinaryDocumentRecords(current => Object.fromEntries(Object.entries(current).map(([id, document]) => {
      const nextPath = document.path ? pathChanges.get(document.path) : undefined;
      return nextPath
        ? [id, { ...document, path: nextPath, title: workspacePathName(nextPath) }]
        : [id, document];
    })));
    setSelectedFolderPath(current => pathChanges.get(current) ?? current);
    await refreshFileNodes();
    if (manager) persistWorkspace(manager);
  }, [binaryDocumentRecords, persistWorkspace, refreshFileNodes]);

  const renameTreeNode = useCallback(async (node: WorkspaceFileNode) => {
    const entered = await requestWorkspacePrompt({ title: 'Перейменувати елемент', label: 'Нова назва', initialValue: node.name, confirmLabel: 'Зберегти' });
    if (entered === null) return;
    try {
      let name = validateWorkspaceName(entered);
      const isMarkdownNote = Boolean(node.documentId && notes.some(note => note.id === node.documentId));
      if (isMarkdownNote) {
        const extension = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
        if (extension && extension !== '.md') throw new Error('Файл нотатки має залишатися у форматі .md.');
        if (!extension) name += '.md';
      }
      const nextPath = parentWorkspacePath(node.path)
        ? `${parentWorkspacePath(node.path)}/${name}`
        : name;
      if (nextPath === node.path) return;
      await flushPendingNoteSaves();
      const pathChanges = buildPathChanges(fileNodes, node.path, nextPath);
      await workspaceFileSystem.rename(activeRepositoryId, node.path, name);
      await refreshAfterRelocation(pathChanges);
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося перейменувати елемент.');
    }
  }, [activeRepositoryId, fileNodes, flushPendingNoteSaves, refreshAfterRelocation, requestWorkspacePrompt]);

  const moveTreeNode = useCallback(async (node: WorkspaceFileNode, targetParentPath: string) => {
    try {
      const target = targetParentPath ? `${targetParentPath}/${node.name}` : node.name;
      if (target === node.path) return;
      await flushPendingNoteSaves();
      const pathChanges = buildPathChanges(fileNodes, node.path, target);
      await workspaceFileSystem.move(activeRepositoryId, node.path, targetParentPath);
      await refreshAfterRelocation(pathChanges);
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося перемістити елемент.');
    }
  }, [activeRepositoryId, fileNodes, flushPendingNoteSaves, refreshAfterRelocation]);

  const deleteTreeNode = useCallback(async (node: WorkspaceFileNode) => {
    const removedNodes = fileNodes.filter(item => isPathWithin(item.path, node.path));
    const removedIds = new Set(removedNodes.flatMap(item => item.documentId ? [item.documentId] : []));
    const removedNotes = notes.filter(note => removedIds.has(note.id));
    const removedBinaries = Object.values(binaryDocumentRecords).filter(document => removedIds.has(document.id));
    const hasUnsavedChanges = removedNotes.some(note => dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id))
      || removedBinaries.some(document => binaryUiState[document.id]?.dirty);
    if (saveState === 'saving') {
      setStorageError('Дочекайтеся завершення поточного збереження перед видаленням.');
      return;
    }
    const details = [
      removedNotes.length ? `Нотаток: ${removedNotes.length}` : '',
      removedNodes.length - removedNotes.length ? `Інших елементів: ${removedNodes.length - removedNotes.length}` : '',
      hasUnsavedChanges ? 'Незбережені зміни буде втрачено.' : '',
    ].filter(Boolean).join('\n');
    const confirmed = await requestWorkspaceConfirmation({
      title: node.kind === 'folder' ? 'Видалити папку та весь її вміст?' : 'Видалити файл?',
      message: `«${node.name}»`,
      details: [details, 'Дію неможливо скасувати.'].filter(Boolean).join('\n\n'),
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    try {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      saveSequence.current += 1;
      await workspaceFileSystem.remove(activeRepositoryId, node.path);

      for (const note of removedNotes) {
        dirtyNoteIds.current.delete(note.id);
        dirtyTitleNoteIds.current.delete(note.id);
        editorStatesRef.current.delete(note.id);
        scrollPositionsRef.current.delete(note.id);
      }
      const manager = managerRef.current;
      if (manager) {
        for (const tab of [...manager.getSnapshot().tabs]) {
          if (removedIds.has(workspaceTabDocumentId(tab))) manager.closeTab(tab.id);
        }
        persistWorkspace(manager);
      }
      setNotes(current => current.filter(note => !removedIds.has(note.id)));
      setBinaryDocumentRecords(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      setBinaryUiState(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      if (attachmentsNoteId && removedIds.has(attachmentsNoteId)) setAttachmentsNoteId(null);
      setSelectedFolderPath(current => isPathWithin(current, node.path) ? parentWorkspacePath(node.path) : current);
      await refreshFileNodes();
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити елемент.');
    }
  }, [activeRepositoryId, attachmentsNoteId, binaryDocumentRecords, binaryUiState, fileNodes, notes, persistWorkspace, refreshFileNodes, requestWorkspaceConfirmation, saveState]);

  const openBinaryDocument = useCallback(async (id: string) => {
    remoteFileOpenSequenceRef.current += 1;
    const manager = managerRef.current;
    if (!manager) return;
    try {
      let document = binaryDocumentRecords[id];
      if (!document) {
        document = await binaryDocumentSource.read(id);
        setBinaryDocumentRecords(current => ({ ...current, [id]: document! }));
      }
      const snapshot = manager.getSnapshot();
      const repository = snapshot.repositories.find(item => item.id === document.repositoryId);
      const existing = snapshot.tabs.find(tab => workspaceTabDocumentType(tab) === 'binary' && workspaceTabDocumentId(tab) === id);
      const branch = existing?.branch ?? repository?.selectedBranch ?? repository?.defaultBranch ?? 'main';
      manager.openTab(tabForBinary(document, branch));
      persistWorkspace(manager);
      setBinaryUiState(current => ({ ...current, [id]: current[id] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 } }));
      setStorageError(null);
      const sequence = ++remoteOpenSequenceRef.current;
      startupRemoteTabRef.current = `binary:${id}:${branch}`;
      void refreshRemoteDocumentRef.current?.(id, 'binary', document.repositoryId, branch, sequence);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити документ.');
    }
  }, [binaryDocumentRecords, persistWorkspace, workspace]);

  const openFileNode = useCallback(async (node: WorkspaceFileNode) => {
    const shouldLoadRemoteOnly = !node.documentId;
    const loadingKey = `${node.repositoryId}\u0000${node.path}`;
    if (shouldLoadRemoteOnly && remoteFileOpeningRef.current.has(loadingKey)) return;
    const openSequence = ++remoteFileOpenSequenceRef.current;
    if (shouldLoadRemoteOnly) remoteFileOpeningRef.current.add(loadingKey);
    let loadingShown = false;
    try {
      let documentId = node.documentId;
      if (!documentId) {
        const repository = workspace?.repositories.find(item => item.id === node.repositoryId);
        if (!repository || node.repositoryId === LOCAL_REPOSITORY_ID) {
          throw new Error(`Локальний файл "${node.path}" не має документа.`);
        }
        const token = readGitHubAccessToken();
        if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
        const branch = repository.selectedBranch ?? repository.defaultBranch;
        const manifest = await remoteManifestStore.get(node.repositoryId, branch);
        const remoteFile = manifest?.files.find(file => file.path === node.path);
        if (!manifest || !remoteFile) {
          throw new Error(`Файл "${node.path}" відсутній у збереженому manifest гілки "${branch}". Оновіть дерево GitHub.`);
        }
        if (remoteFile.size > 50 * 1024 * 1024) {
          const details = remoteFile.size > 100 * 1024 * 1024
            ? 'GitHub блокує додавання звичайних Git-файлів понад 100 MiB. Цей запис може бути історичним, тому завантаження може завершитися помилкою.'
            : 'GitHub попереджає про файли понад 50 MiB. Завантаження може зайняти час і потребувати значного обсягу пам’яті браузера.';
          const confirmed = await requestWorkspaceConfirmation({
            title: 'Великий файл',
            message: `Файл «${node.name}» має розмір ${formatFileSize(remoteFile.size)}.`,
            details,
            confirmLabel: 'Завантажити',
            warning: true,
          });
          if (!confirmed) return;
        }
        if (openSequence !== remoteFileOpenSequenceRef.current) return;
        setRemoteFileLoadingPaths(current => new Set(current).add(loadingKey));
        loadingShown = true;
        const client = new GitHubClient(token, repository.owner, repository.name);
        const downloaded = await downloadGitHubRepositoryFile(client, {
          headSha: manifest.headSha,
          files: [{ path: remoteFile.path, sha: remoteFile.sha, size: remoteFile.size, mode: remoteFile.mode }],
        }, node.path);
        if (!downloaded) throw new Error(`Не вдалося завантажити "${node.path}" за SHA з manifest.`);
        const cachedNode = await cacheRemoteWorkspaceFile(node.repositoryId, downloaded, remoteFile);
        documentId = cachedNode.documentId;
        if (!documentId) throw new Error(`Файл "${node.path}" не отримав локальний document ID після завантаження.`);
        let materializedNote: DocumentRecord | null = null;
        if (downloaded.kind === 'note') {
          const meta = (await documentSource.list()).find(item => item.id === documentId);
          if (!meta) throw new Error(`Не знайдено метадані нотатки "${node.path}" після завантаження.`);
          materializedNote = { ...meta, ...await documentSource.read(documentId) };
          setNotes(current => current.some(item => item.id === materializedNote!.id)
            ? current.map(item => item.id === materializedNote!.id ? materializedNote! : item)
            : [...current, materializedNote!]);
        }
        if (managerRef.current?.getSnapshot().activeRepositoryId === node.repositoryId) {
          await refreshFileNodes(node.repositoryId);
        }
        if (openSequence !== remoteFileOpenSequenceRef.current
          || managerRef.current?.getSnapshot().activeRepositoryId !== node.repositoryId) return;
        if (materializedNote) openNote(materializedNote);
        else await openBinaryDocument(documentId);
      } else {
        const note = notes.find(item => item.id === documentId);
        if (note) openNote(note);
        else await openBinaryDocument(documentId);
      }
      setStorageError(null);
      if (window.matchMedia('(max-width: 700px)').matches) setSidebarOpen(false);
    } catch (error) {
      if (openSequence === remoteFileOpenSequenceRef.current) {
        setStorageError(error instanceof Error ? error.message : `Не вдалося відкрити "${node.path}".`);
      }
    } finally {
      if (shouldLoadRemoteOnly) {
        remoteFileOpeningRef.current.delete(loadingKey);
        if (loadingShown) {
          setRemoteFileLoadingPaths(current => {
            const next = new Set(current);
            next.delete(loadingKey);
            return next;
          });
        }
      }
    }
  }, [notes, openNote, openBinaryDocument, workspace, refreshFileNodes, requestWorkspaceConfirmation]);

  const openWorkspaceLink = useCallback((target: string): boolean => {
    if (!activeNote?.path) return false;
    const repositoryId = activeNote.repositoryId;
    const path = resolveWorkspaceLinkPath(activeNote.path, target, window.location.origin);
    if (!path) return false;
    const node = fileNodes.find(item => item.repositoryId === repositoryId && item.kind === 'file' && item.path === path);
    if (node) {
      void openFileNode(node);
      return true;
    }

    const repository = workspace?.repositories.find(item => item.id === repositoryId);
    if (!repository || repositoryId === LOCAL_REPOSITORY_ID) {
      void listWorkspaceTree(repositoryId).then(nodes => {
        const refreshedNode = nodes.find(item => item.repositoryId === repositoryId && item.kind === 'file' && item.path === path);
        if (refreshedNode) {
          void openFileNode(refreshedNode);
          return;
        }
        setStorageError(`Файл "${path}" не знайдено в активному робочому просторі.`);
      }).catch(error => {
        setStorageError(error instanceof Error ? error.message : `Не вдалося відкрити файл "${path}".`);
      });
      return true;
    }

    const token = readGitHubAccessToken();
    if (!token) {
      setStorageError('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      return true;
    }

    // The source tab owns its branch context, independently of the repository picker.
    const branch = activeTab?.repositoryId === repositoryId
      ? activeTab.branch
      : repository.selectedBranch ?? repository.defaultBranch;
    const diagnostic = {
      remoteTree: 'not requested',
      remoteFile: 'not checked',
      blobDownload: 'not started',
      localCache: 'not updated',
      documentOpen: 'not started',
    };
    void (async () => {
      const client = new GitHubClient(token, repository.owner, repository.name);
      diagnostic.remoteTree = 'requesting';
      const snapshot = await client.getRepositorySnapshot(branch);
      if (logoutInProgressRef.current) return;
      diagnostic.remoteTree = `loaded; head=${snapshot.headSha}; files=${snapshot.files.length}`;
      const currentManifest = createGitHubRepositoryManifest(repositoryId, branch, snapshot);
      const storedManifest = await remoteManifestStore.get(repositoryId, branch);
      if (logoutInProgressRef.current) return;
      if (!storedManifest || storedManifest.headSha === currentManifest.headSha) {
        await persistRemoteManifestWorkspace(currentManifest);
      }
      const remoteFile = snapshot.files.find(file => file.path === path);
      if (!remoteFile) {
        diagnostic.remoteFile = 'not found (exact, case-sensitive path match)';
        const filename = path.split('/').at(-1)?.toLowerCase();
        const similarPaths = snapshot.files
          .filter(file => file.path.split('/').at(-1)?.toLowerCase() === filename)
          .map(file => file.path)
          .slice(0, 10);
        throw new Error(`Target path is absent from the returned Git tree. Same-filename paths: ${similarPaths.join(' | ') || '(none)'}`);
      }
      diagnostic.remoteFile = `found; sha=${remoteFile.sha}; size=${remoteFile.size}; mode=${remoteFile.mode}`;
      diagnostic.blobDownload = 'requesting';
      const downloaded = await downloadGitHubRepositoryFile(client, snapshot, path);
      if (logoutInProgressRef.current) return;
      if (!downloaded) throw new Error('The target disappeared from the snapshot before blob download.');
      diagnostic.blobDownload = `downloaded; kind=${downloaded.kind}`;
      const manifestFile = currentManifest.files.find(file => file.path === path);
      const cachedNode = await cacheRemoteWorkspaceFile(repositoryId, downloaded, manifestFile);
      if (logoutInProgressRef.current) return;
      diagnostic.localCache = `cached; nodeId=${cachedNode.id}; documentId=${cachedNode.documentId ?? '(missing)'}`;
      const refreshedNodes = await listWorkspaceTree(repositoryId);
      if (workspace?.activeRepositoryId === repositoryId) setFileNodes(refreshedNodes);

      if (!cachedNode.documentId) throw new Error(`File "${path}" has no local document record after caching.`);
      if (downloaded.kind === 'note') {
        const meta = (await documentSource.list()).find(item => item.id === cachedNode.documentId);
        if (!meta) throw new Error(`Note metadata for "${path}" was not found after caching.`);
        const note = { ...meta, ...await documentSource.read(meta.id) };
        setNotes(current => current.some(item => item.id === note.id)
          ? current.map(item => item.id === note.id ? note : item)
          : [...current, note]);
        setStorageError(null);
        openNote(note);
      } else {
        await openBinaryDocument(cachedNode.documentId);
      }
      diagnostic.documentOpen = 'opened';
    })().catch(error => {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const apiDetails = error instanceof GitHubApiError
        ? `\nhttpStatus: ${error.status}\napiEndpoint: ${error.endpoint}`
        : '';
      const details = [
        'GitNotes internal-link diagnostic',
        `repositoryId: ${repositoryId}`,
        `repository: ${repository.owner}/${repository.name}`,
        `branch: ${branch}`,
        `sourceNote: ${activeNote.path}`,
        `originalTarget: ${target}`,
        `resolvedPath: ${path}`,
        'localTreeBeforeLookup: miss',
        `remoteTree: ${diagnostic.remoteTree}`,
        `remoteFile: ${diagnostic.remoteFile}`,
        `blobDownload: ${diagnostic.blobDownload}`,
        `localCache: ${diagnostic.localCache}`,
        `documentOpen: ${diagnostic.documentOpen}`,
        `error: ${errorMessage}${apiDetails}`,
      ].join('\n');
      setStorageError(details);
    });
    return true;
  }, [activeNote, activeTab, fileNodes, openFileNode, openNote, openBinaryDocument, workspace]);

  const importBinaryDocument = useCallback(async (file: File) => {
    try {
      const name = validateWorkspaceName(file.name);
      if (!canImportDocument(name, file.type)) {
        throw new Error('Підтримуються формати DOCX, XLSX, PPTX, MD, HTML, SVG, PDF та поширені формати зображень.');
      }
      const now = Date.now();
      const targetFolder = selectedFolderPath || (activeRepositoryId === LOCAL_REPOSITORY_ID ? 'Documents' : '');
      const path = targetFolder ? `${targetFolder}/${name}` : name;
      const document: BinaryDocumentRecord = {
        id: crypto.randomUUID(), repositoryId: activeRepositoryId, title: name, path,
        content: file, mediaType: file.type || 'application/octet-stream', size: file.size,
        syncState: 'local', createdAt: now, updatedAt: now,
      };
      await workspaceFileSystem.createBinaryDocument(document, path);
      const stored = await binaryDocumentSource.read(document.id);
      await refreshFileNodes();
      setBinaryDocumentRecords(current => ({ ...current, [document.id]: stored }));
      const manager = managerRef.current;
      if (manager) { manager.openTab(tabForBinary(stored, activeRepository?.selectedBranch ?? activeRepository?.defaultBranch ?? 'main')); persistWorkspace(manager); }
      setBinaryUiState(current => ({ ...current, [document.id]: { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 } }));
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося імпортувати документ.');
    }
  }, [activeRepository, activeRepositoryId, persistWorkspace, refreshFileNodes, selectedFolderPath]);

  const saveBinaryDocument = useCallback(async (documentId: string, content: Blob) => {
    setBinaryUiState(current => ({ ...current, [documentId]: { ...(current[documentId] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 }), saveState: 'saving' } }));
    try {
      await binaryDocumentSource.write(documentId, content);
      const refreshed = await binaryDocumentSource.read(documentId);
      setBinaryDocumentRecords(current => ({ ...current, [documentId]: refreshed }));
      setBinaryUiState(current => ({ ...current, [documentId]: { ...(current[documentId] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 }), dirty: false, saveState: 'saved' } }));
      setStorageError(null);
    } catch (error) {
      setBinaryUiState(current => ({ ...current, [documentId]: { ...(current[documentId] ?? { dirty: true, saveState: 'saved', printRequest: 0, downloadRequest: 0 }), saveState: 'error' } }));
      setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти документ.');
      throw error;
    }
  }, []);

  const deleteActiveBinaryDocument = useCallback(async () => {
    if (!activeBinaryDocument) return;
    const confirmed = await requestWorkspaceConfirmation({ title: 'Видалити документ?', message: `«${activeBinaryDocument.title}» буде видалено з локального сховища.`, confirmLabel: 'Видалити', danger: true });
    if (!confirmed) return;
    try {
      if (activeBinaryDocument.path) await workspaceFileSystem.remove(activeBinaryDocument.repositoryId, activeBinaryDocument.path);
      else await binaryDocumentSource.remove(activeBinaryDocument.id);
      const manager = managerRef.current;
      manager?.closeTab(`binary:${activeBinaryDocument.id}`);
      setBinaryDocumentRecords(current => { const next = { ...current }; delete next[activeBinaryDocument.id]; return next; });
      setBinaryUiState(current => { const next = { ...current }; delete next[activeBinaryDocument.id]; return next; });
      if (manager) persistWorkspace(manager);
      await refreshFileNodes();
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити документ.');
    }
  }, [activeBinaryDocument, persistWorkspace, refreshFileNodes, requestWorkspaceConfirmation]);

  const closeTab = useCallback(async (tabId: string) => {
    const manager = managerRef.current;
    if (!manager) return;
    const tab = manager.getSnapshot().tabs.find(item => item.id === tabId);
    if (tab && workspaceTabDocumentType(tab) === 'binary') {
      const documentId = workspaceTabDocumentId(tab);
      if (binaryUiState[documentId]?.dirty && !await requestWorkspaceConfirmation({ title: 'Відкинути незбережені зміни?', message: 'Документ має незбережені зміни. Якщо закрити вкладку, ці зміни буде втрачено.', confirmLabel: 'Закрити без збереження', danger: true })) return;
      setBinaryDocumentRecords(current => { const next = { ...current }; delete next[documentId]; return next; });
      setBinaryUiState(current => { const next = { ...current }; delete next[documentId]; return next; });
    }
    manager.closeTab(tabId);
    persistWorkspace(manager);
  }, [binaryUiState, persistWorkspace, requestWorkspaceConfirmation]);

  const deleteActiveNote = useCallback(async () => {
    if (!activeNote) return;
    const confirmed = await requestWorkspaceConfirmation({ title: 'Видалити нотатку?', message: `«${activeNote.title}» буде видалено з локального сховища.`, confirmLabel: 'Видалити', danger: true });
    if (!confirmed) return;
    try {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      saveSequence.current += 1;
      if (activeNote.path) await workspaceFileSystem.remove(activeNote.repositoryId, activeNote.path);
      else await documentSource.remove(activeNote.id);
      scrollPositionsRef.current.delete(activeNote.id);
      dirtyNoteIds.current.delete(activeNote.id);
      dirtyTitleNoteIds.current.delete(activeNote.id);
      const manager = managerRef.current;
      manager?.closeTab(`note:${activeNote.id}`);
      const remaining = notes.filter(note => note.id !== activeNote.id);
      if (remaining.length === 0) {
        const replacement = makeNote('Без назви', '', 'Notes', LOCAL_REPOSITORY_ID);
        await workspaceFileSystem.createDocument(replacement, replacement.path!);
        setNotes([replacement]);
        manager?.openTab(tabForNote(replacement));
      } else {
        setNotes(remaining);
        if (manager && !manager.getSnapshot().activeTabId) manager.openTab(tabForNote(remaining[0]));
      }
      if (manager) persistWorkspace(manager);
      await refreshFileNodes();
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити нотатку.');
    }
  }, [activeNote, notes, persistWorkspace, refreshFileNodes, requestWorkspaceConfirmation]);

  const addImageToNote = useCallback(async (noteId: string, file: File): Promise<string> => {
    try {
      const compressed = await compressImage(file);
      const attachment = await noteAttachmentStore.add(noteId, compressed);
      setStorageError(null);
      return attachment.id;
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося додати зображення.');
      throw error;
    }
  }, []);

  const resolveNoteAttachment = useCallback(async (noteId: string, attachmentId: string): Promise<Blob> => {
    const attachment = await noteAttachmentStore.read(attachmentId);
    if (attachment.noteId !== noteId) throw new Error('Вкладення не належить цій нотатці.');
    return attachment.content;
  }, []);

  const resolveWorkspaceImage = useCallback(async (notePath: string, target: string): Promise<Blob | null> => {
    const repositoryId = activeNote?.repositoryId ?? activeRepositoryId;
    const localImage = await resolveLocalWorkspaceImage(repositoryId, notePath, target);
    if (localImage || repositoryId === LOCAL_REPOSITORY_ID) return localImage;

    const repository = workspace?.repositories.find(item => item.id === repositoryId);
    if (!repository) return null;
    const branch = activeTab?.repositoryId === repositoryId
      ? activeTab.branch
      : repository.selectedBranch ?? repository.defaultBranch;
    const token = readGitHubAccessToken();
    if (!token) return null;
    const manifest = await remoteManifestStore.get(repositoryId, branch);
    if (!manifest || logoutInProgressRef.current) return null;

    const remoteImage = await downloadRemoteWorkspaceImage(
      new GitHubClient(token, repository.owner, repository.name),
      manifest,
      notePath,
      target,
    );
    if (!remoteImage || logoutInProgressRef.current) return null;
    const manifestFile = manifest.files.find(file => file.path === remoteImage.path);
    if (!manifestFile) return null;
    await cacheRemoteWorkspaceFile(repositoryId, remoteImage, manifestFile);
    if (managerRef.current?.getSnapshot().activeRepositoryId === repositoryId) {
      await refreshFileNodes(repositoryId);
    }
    return remoteImage.content;
  }, [activeNote?.repositoryId, activeRepositoryId, activeTab, refreshFileNodes, workspace]);

  const handleEditorContentChange = useCallback((content: string) => {
    const noteId = activeNoteIdRef.current;
    if (!noteId) return;
    dirtyNoteIds.current.add(noteId);
    setNotes(current => current.map(note => note.id === noteId
      ? { ...note, content, syncState: note.path ? (note.syncState === 'conflict' ? 'conflict' : 'dirty') : 'local', updatedAt: Date.now() }
      : note));
  }, []);

  const handleScrollPositionChange = useCallback((documentId: string, position: DocumentScrollPosition) => {
    if (!notes.some(note => note.id === documentId)) return;
    scrollPositionsRef.current.set(documentId, position);
  }, [notes]);

  const selectLocalWorkspace = async () => {
    await flushPendingNoteSaves();
    const manager = managerRef.current;
    if (!manager) throw new Error('Робочий простір ще не готовий.');
    manager.activateRepository(LOCAL_REPOSITORY_ID);
    setSidebarView('files');
    setSelectedFolderPath('');
    await refreshFileNodes(LOCAL_REPOSITORY_ID);
    persistWorkspace(manager);
    setStorageError(null);
    setGithubConnectionOpen(false);
  };

  const connectGitHubRepository = async (selection: GitHubRepositorySelection) => {
    const manager = managerRef.current;
    const token = readGitHubAccessToken();
    if (!manager || !token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
    await flushPendingNoteSaves();
    const repository = selection.repository;
    const repositoryId = githubBranchWorkspaceId(repository.owner.login, repository.name, selection.branch);
    const existing = manager.getSnapshot().repositories.find(item => item.id === repositoryId);
    const previousActiveRepositoryId = manager.getSnapshot().activeRepositoryId ?? LOCAL_REPOSITORY_ID;
    let headSha = existing?.lastKnownHead;
    if (!existing) manager.registerRepository({
      id: repositoryId, owner: repository.owner.login, name: repository.name,
      defaultBranch: repository.default_branch, selectedBranch: selection.branch, isPrivate: repository.private,
    });
    manager.activateRepository(repositoryId);
    try {
      const client = new GitHubClient(token, repository.owner.login, repository.name);
      const currentManifest = await readGitHubRepositoryManifest(client, repositoryId, selection.branch);
      const [storedManifest, cachedBaseline] = await Promise.all([
        remoteManifestStore.get(repositoryId, selection.branch),
        database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const baselineManifest = storedManifest ?? (existing?.lastKnownHead && cachedBaseline.length
        ? createRemoteRepositoryManifest(
          repositoryId, selection.branch, existing.lastKnownHead,
          cachedBaseline.map(file => ({ path: file.path, sha: file.sha, size: 0, mode: file.mode, kind: file.kind })),
        )
        : undefined);
      const manifest = baselineManifest && baselineManifest.headSha !== currentManifest.headSha
        ? baselineManifest
        : currentManifest;
      await persistRemoteManifestWorkspace(manifest);
      headSha = baselineManifest && baselineManifest.headSha !== currentManifest.headSha
        ? (existing?.lastKnownHead ?? baselineManifest.headSha)
        : currentManifest.headSha;
      const metas = await documentSource.list();
      setNotes(await Promise.all(metas.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) }))));
    } catch (error) {
      if (existing) manager.registerRepository(existing);
      else manager.removeRepository(repositoryId);
      manager.activateRepository(previousActiveRepositoryId);
      throw error;
    }
    manager.registerRepository({
      id: repositoryId, owner: repository.owner.login, name: repository.name,
      defaultBranch: repository.default_branch, selectedBranch: selection.branch, isPrivate: repository.private, lastKnownHead: headSha,
    });
    manager.activateRepository(repositoryId);
    setSelectedFolderPath('');
    await refreshFileNodes(repositoryId);
    persistWorkspace(manager);
    setRemoteInspection(null);
    setRemoteCheckError(null);
    setGithubConnectionOpen(false);
  };

  const createWorkingTreeCommit = async () => {
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || workingTreeCommitting) return;
    if (saveState === 'saving') {
      setWorkingTreeError('Дочекайтеся завершення локального збереження перед комітом.');
      return;
    }
    let currentChanges;
    try {
      currentChanges = await readWorkingTree(activeRepositoryId, notes);
    } catch (error) {
      setWorkingTreeError(error instanceof Error ? error.message : 'Не вдалося прочитати локальні зміни.');
      return;
    }
    if (!currentChanges.length) return;
    const message = await requestWorkspacePrompt({
      title: 'Створити коміт', label: 'Повідомлення коміту',
      initialValue: `Update ${currentChanges.length} files`, confirmLabel: 'Створити коміт',
    });
    if (message === null || !message.trim()) return;
    const unsavedBinary = Object.values(binaryDocumentRecords).some(document =>
      document.repositoryId === activeRepositoryId && binaryUiState[document.id]?.dirty,
    );
    if (unsavedBinary) {
      setWorkingTreeError('Спочатку збережіть відкриті Office або HTML-документи.');
      return;
    }
    setWorkingTreeCommitting(true);
    setWorkingTreeError(null);
    setWorkingTreeNotice(null);
    try {
      await flushPendingNoteSaves();
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
      const expectedHead = workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
      const result = await commitWorkingTree(client, activeRepositoryId, branch, expectedHead, message.trim());
      const committedById = new Map(result.documents.map(document => [document.id, document]));
      setNotes(current => current.map(note => {
        const committed = committedById.get(note.id);
        if (!committed || committed.kind !== 'note') return note;
        const unchanged = note.content === committed.contentSnapshot && note.path === committed.path;
        return { ...note, baseSha: committed.baseSha, baseMode: committed.mode, syncState: unchanged ? 'clean' : 'dirty' };
      }));
      setBinaryDocumentRecords(current => Object.fromEntries(Object.entries(current).map(([id, document]) => {
        const committed = committedById.get(id);
        if (!committed || committed.kind !== 'binary') return [id, document];
        return [id, { ...document, baseSha: committed.baseSha, baseMode: committed.mode, syncState: binaryUiState[id]?.dirty ? 'dirty' : 'clean' }];
      })));
      const manager = managerRef.current;
      if (manager) {
        manager.registerRepository({ ...activeRepository, lastKnownHead: result.commit.sha });
        persistWorkspace(manager);
        setCommitHistoryRefreshKey(current => current + 1);
      }
      setRemoteInspection(null);
      setRemoteCheckError(null);
      setWorkingTreeNotice(`Коміт створено: ${result.commit.sha.slice(0, 7)}`);
      setWorkingTreeError(null);
      setStorageError(null);
    } catch (error) {
      if (error instanceof GitHubConflictError) {
        setWorkingTreeError('Гілка GitHub змінилася під час створення коміту. Локальні зміни збережені. Завантажую огляд віддалених змін.');
        await checkRemoteRepository();
      } else if (error instanceof GitHubRateLimitError) {
        const seconds = Math.max(1, Math.ceil(error.retryAfterMs / 1000));
        setWorkingTreeError(`GitHub обмежив частоту запитів. Повторіть коміт приблизно через ${seconds} с. Локальні зміни збережені.`);
      } else {
        setWorkingTreeError(error instanceof Error ? error.message : 'Не вдалося створити коміт.');
      }
    } finally {
      setWorkingTreeCommitting(false);
    }
  };

  const checkRemoteRepository = async () => {
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || remoteChecking) return;
    setRemoteChecking(true);
    setRemoteCheckError(null);
    try {
      await flushPendingNoteSaves();
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
      const localChanges = await readWorkingTree(activeRepositoryId, notes);
      const unsavedBinaryChanges: WorkingTreeChange[] = Object.values(binaryDocumentRecords)
        .filter(document => document.repositoryId === activeRepositoryId && document.path && binaryUiState[document.id]?.dirty)
        .map(document => ({
          id: `modified:${document.id}`, kind: 'modified' as const, documentId: document.id,
          documentKind: 'binary' as const, path: document.path!, baseSha: document.baseSha,
        }));
      const inspection = await inspectRemoteRepository(
        client, activeRepositoryId, branch, expectedHead, [...localChanges, ...unsavedBinaryChanges],
      );
      setRemoteInspection(inspection);
    } catch (error) {
      setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося перевірити віддалені зміни.');
    } finally {
      setRemoteChecking(false);
    }
  };

  const refreshRemoteRepository = async () => {
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || remoteChecking) return;
    setRemoteChecking(true);
    setRemoteCheckError(null);
    setWorkingTreeNotice(null);
    try {
      if (saveState === 'saving') throw new Error('Дочекайтеся завершення локального збереження.');
      await flushPendingNoteSaves();
      const unsavedBinary = Object.values(binaryDocumentRecords).some(document =>
        document.repositoryId === activeRepositoryId && binaryUiState[document.id]?.dirty,
      );
      if (unsavedBinary) throw new Error('Спочатку збережіть відкриті Office або HTML-документи.');
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
      const localChanges = await readWorkingTree(activeRepositoryId, notes);
      const inspection = await inspectRemoteRepository(client, activeRepositoryId, branch, expectedHead, localChanges);
      const snapshot = await downloadGitHubRepositoryFiles(client, branch);
      if (snapshot.headSha !== inspection.headSha) {
        throw new Error('Гілка GitHub змінилася під час оновлення. Перевірте віддалені зміни ще раз.');
      }
      const conflictingPaths = new Set(inspection.changes.filter(change => change.conflictsWithLocal).map(change => change.path));
      const applied = await applyRemoteWorkspaceRefresh(activeRepositoryId, snapshot.files, conflictingPaths);
      if (applied.conflicts === 0) {
        await persistRemoteManifestWorkspace(createGitHubRepositoryManifest(activeRepositoryId, branch, snapshot.tree));
      }

      const metadata = await documentSource.list();
      const refreshedNotes = await Promise.all(metadata.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
      const replacedNoteIds = refreshedNotes.filter(note => {
        const previous = notes.find(item => item.id === note.id);
        return previous && previous.content !== note.content;
      }).map(note => note.id);
      for (const id of replacedNoteIds) {
        editorStatesRef.current.delete(id);
        scrollPositionsRef.current.delete(id);
        dirtyNoteIds.current.delete(id);
        dirtyTitleNoteIds.current.delete(id);
      }
      for (const id of applied.removedDocumentIds) {
        editorStatesRef.current.delete(id);
        scrollPositionsRef.current.delete(id);
        dirtyNoteIds.current.delete(id);
        dirtyTitleNoteIds.current.delete(id);
        managerRef.current?.closeTab(`note:${id}`);
        managerRef.current?.closeTab(`binary:${id}`);
      }
      setNotes(refreshedNotes);
      const binaryMetadata = await binaryDocumentSource.list();
      const refreshedBinaries = await Promise.all(binaryMetadata.map(item => binaryDocumentSource.read(item.id)));
      setBinaryDocumentRecords(Object.fromEntries(refreshedBinaries.map(item => [item.id, item])));
      const manager = managerRef.current;
      const inspectedHead = applied.conflicts === 0 ? snapshot.headSha : expectedHead;
      if (manager && applied.conflicts === 0) {
        manager.registerRepository({ ...activeRepository, lastKnownHead: snapshot.headSha });
        persistWorkspace(manager);
      }
      await refreshFileNodes(activeRepositoryId);
      const latestChanges = await readWorkingTree(activeRepositoryId, refreshedNotes);
      const nextInspection = await inspectRemoteRepository(client, activeRepositoryId, branch, inspectedHead, latestChanges);
      setRemoteInspection(nextInspection);
      setWorkingTreeNotice(
        `Оновлено з GitHub: додано ${applied.added}, змінено ${applied.updated}, видалено ${applied.deleted}. Конфліктів: ${applied.conflicts}.`,
      );
      setWorkingTreeError(null);
      setStorageError(null);
    } catch (error) {
      setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося оновити робочий простір із GitHub.');
    } finally {
      setRemoteChecking(false);
    }
  };

  const resolveRemoteConflict = async (change: RemoteRepositoryChange, resolution: RemoteConflictResolution) => {
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || remoteChecking || !remoteInspection || !change.conflictsWithLocal) return;
    if (resolution === 'take-remote') {
      const confirmed = await requestWorkspaceConfirmation({
        title: change.kind === 'deleted' ? 'Видалити локальну версію?' : 'Прийняти версію GitHub?',
        message: change.kind === 'deleted'
          ? `Видалити локальний файл «${change.path}» відповідно до GitHub?`
          : `Замінити локальний файл «${change.path}» версією з GitHub?`,
        details: 'Локальний вміст цього файлу буде втрачено. Дія змінює лише локальний робочий простір і не створює коміт.',
        confirmLabel: change.kind === 'deleted' ? 'Видалити локальний файл' : 'Прийняти GitHub',
        danger: true,
      });
      if (!confirmed) return;
    }

    setRemoteChecking(true);
    setResolvingRemoteChangeId(change.id);
    setRemoteCheckError(null);
    try {
      if (saveState === 'saving') throw new Error('Дочекайтеся завершення локального збереження.');
      await flushPendingNoteSaves();
      const unsavedBinary = Object.values(binaryDocumentRecords).some(document =>
        document.repositoryId === activeRepositoryId && binaryUiState[document.id]?.dirty,
      );
      if (unsavedBinary) throw new Error('Спочатку збережіть відкриті Office або HTML-документи.');
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
      const snapshot = await client.getRepositorySnapshot(branch);
      if (snapshot.headSha !== remoteInspection.headSha) {
        throw new Error('Гілка GitHub змінилася після перевірки. Перевірте віддалені зміни ще раз.');
      }
      const remoteFile = await downloadGitHubRepositoryFile(client, snapshot, change.path);
      if (change.kind === 'deleted' ? remoteFile !== null : remoteFile === null) {
        throw new Error('Віддалений файл змінився після перевірки. Оновіть список конфліктів.');
      }
      const applied = await resolveRemoteWorkspaceConflict(activeRepositoryId, change, remoteFile, resolution);

      const metadata = await documentSource.list();
      const refreshedNotes = await Promise.all(metadata.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
      const replacedNoteIds = refreshedNotes.filter(note => {
        const previous = notes.find(item => item.id === note.id);
        return previous && (previous.content !== note.content || previous.path !== note.path);
      }).map(note => note.id);
      for (const id of replacedNoteIds) {
        editorStatesRef.current.delete(id);
        scrollPositionsRef.current.delete(id);
        dirtyNoteIds.current.delete(id);
        dirtyTitleNoteIds.current.delete(id);
      }
      for (const id of applied.removedDocumentIds) {
        editorStatesRef.current.delete(id);
        scrollPositionsRef.current.delete(id);
        dirtyNoteIds.current.delete(id);
        dirtyTitleNoteIds.current.delete(id);
        managerRef.current?.closeTab(`note:${id}`);
        managerRef.current?.closeTab(`binary:${id}`);
      }
      setNotes(refreshedNotes);

      const binaryMetadata = await binaryDocumentSource.list();
      const refreshedBinaries = await Promise.all(binaryMetadata.map(item => binaryDocumentSource.read(item.id)));
      setBinaryDocumentRecords(Object.fromEntries(refreshedBinaries.map(item => [item.id, item])));
      setBinaryUiState(current => {
        const next = { ...current };
        for (const id of [...applied.updatedDocumentIds, ...applied.createdDocumentIds]) {
          if (refreshedBinaries.some(document => document.id === id)) {
            next[id] = { dirty: false, saveState: 'saved', printRequest: current[id]?.printRequest ?? 0, downloadRequest: current[id]?.downloadRequest ?? 0 };
          }
        }
        for (const id of applied.removedDocumentIds) delete next[id];
        return next;
      });

      const manager = managerRef.current;
      if (manager) {
        for (const note of refreshedNotes) {
          if (applied.updatedDocumentIds.includes(note.id) && manager.getSnapshot().tabs.some(tab => tab.id === `note:${note.id}`)) {
            manager.updateTab(`note:${note.id}`, { title: note.title || 'Без назви' });
          }
        }
        for (const document of refreshedBinaries) {
          if (applied.updatedDocumentIds.includes(document.id) && manager.getSnapshot().tabs.some(tab => tab.id === `binary:${document.id}`)) {
            manager.updateTab(`binary:${document.id}`, { title: document.title });
          }
        }
      }

      await refreshFileNodes(activeRepositoryId);
      const latestChanges = await readWorkingTree(activeRepositoryId, refreshedNotes);
      let nextInspection = await inspectRemoteRepository(client, activeRepositoryId, branch, expectedHead, latestChanges);
      if (nextInspection.changes.length === 0) {
        if (manager) {
          manager.registerRepository({ ...activeRepository, lastKnownHead: snapshot.headSha });
          persistWorkspace(manager);
        }
        nextInspection = await inspectRemoteRepository(client, activeRepositoryId, branch, snapshot.headSha, latestChanges);
      } else if (manager) {
        persistWorkspace(manager);
      }
      setRemoteInspection(nextInspection);
      setWorkingTreeNotice(resolution === 'keep-local'
        ? `Локальну версію «${change.path}» залишено. Вона залишилася локальною зміною.`
        : `Версію GitHub для «${change.path}» прийнято.`);
      setWorkingTreeError(null);
      setStorageError(null);
    } catch (error) {
      setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося розв’язати конфлікт.');
    } finally {
      setRemoteChecking(false);
      setResolvingRemoteChangeId(null);
    }
  };

  const isRemoteRepository = activeRepositoryId !== LOCAL_REPOSITORY_ID;
  const activeBinaryOpenTarget = activeBinaryDocument
    ? resolveDocumentOpenTarget(activeBinaryDocument.title, activeBinaryDocument.mediaType)
    : null;
  const activeBinaryHandler = activeBinaryOpenTarget?.handler;

  return (
    <main className={"app-shell" + (preferences.density === "compact" ? " density-compact" : "")}>
      <header className="topbar">
        <button className="icon-button mobile-toggle" aria-label="Перемкнути навігацію" title={sidebarOpen ? 'Згорнути бічну панель' : 'Розгорнути бічну панель'} onClick={toggleSidebar}>{sidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}</button>
        <div className="brand-mark">G</div><strong className="brand-name">GitNotes</strong>
        <button
          type="button"
          className="repo-indicator repo-picker-trigger"
          data-testid="active-repository-label"
          aria-label="Активний репозиторій"
          title="Обрати репозиторій"
          onClick={() => setGithubConnectionOpen(true)}
          disabled={saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteFileLoadingPaths.size > 0 || githubConnectionOpen}
        >
          <GitBranch size={15} />
          <span>{activeRepository.name}</span>
          {isRemoteRepository && activeRepository.isPrivate === true && <span className="repository-visibility-private" role="img" aria-label="Приватний репозиторій" title="Приватний репозиторій. Нотатки доступні лише користувачам із доступом."><LockKeyhole size={15} /></span>}
          {isRemoteRepository && activeRepository.isPrivate === false && <span className="repository-visibility-public" role="img" aria-label="Публічний репозиторій" title="Репозиторій відкритий. Нотатки з цього репозиторію видні всім."><LockKeyholeOpen size={15} /></span>}
        </button>
        <div className="top-actions">
          <button className="icon-button" aria-label="Пошук у робочому просторі" title="Пошук по всіх локальних нотатках і документах" onClick={() => setSearchOpen(true)} disabled={saveState === 'loading'}><Search size={18} /></button>
          <div className="account-menu" ref={accountMenuRef}>
            <button type="button" className="account-menu-trigger" aria-label="Обліковий запис" title="Обліковий запис" aria-haspopup="menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen(open => !open)}>
              {githubUser?.avatar_url ? <img src={githubUser.avatar_url} alt="" /> : <UserRound size={19} />}
            </button>
            {accountMenuOpen && <div className="account-menu-popover" role="menu" aria-label="Меню облікового запису">
              <div className="account-menu-identity">
                {githubUser?.avatar_url ? <img src={githubUser.avatar_url} alt="" /> : <UserRound size={20} />}
                <div><strong>{githubUser?.login ?? (readGitHubAccessToken() ? 'GitHub' : 'Локальний режим')}</strong><span>{readGitHubAccessToken() ? 'GitHub account' : 'Без підключеного акаунта'}</span></div>
              </div>
              <div className="account-menu-divider" />
              <button type="button" role="menuitem" onClick={() => { setHelpOpen(true); }}><CircleHelp size={16} />Довідка</button>
              <button type="button" role="menuitem" onClick={() => { setSettingsOpen(true); }}><Settings size={16} />Налаштування</button>
              {readGitHubAccessToken() && <>
                <div className="account-menu-divider" />
                <button type="button" role="menuitem" className="account-menu-logout" aria-label={logoutInProgress ? 'Вихід…' : 'Вийти з акаунта'} disabled={logoutInProgress || saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteFileLoadingPaths.size > 0 || githubConnectionOpen || Object.values(binaryUiState).some(state => state.saveState === 'saving')} onClick={() => { setAccountMenuOpen(false); void logout(); }}><LogOut size={16} />Вийти з акаунта</button>
              </>}
            </div>}
          </div>
        </div>
      </header>
      {storageError && <div className="storage-error" role="alert"><pre>{storageError}</pre><button type="button" className="storage-error-copy" aria-label="Копіювати діагностику" onClick={() => { if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(storageError); }}><Copy size={14} />Копіювати</button></div>}
      <div className="workspace">
        {sidebarOpen && <button type="button" className="sidebar-backdrop" aria-label="Закрити навігацію" onClick={toggleSidebar} />}
        {sidebarOpen && <aside className="sidebar" style={{ width: sidebarWidth }}>
          <button type="button" className="sidebar-resize-handle" role="separator" aria-orientation="vertical" aria-label="Змінити ширину бічної панелі" aria-valuemin={220} aria-valuemax={420} aria-valuenow={sidebarWidth} tabIndex={0}
            onPointerDown={event => {
              sidebarResizeStartRef.current = { pointerX: event.clientX, width: sidebarWidth };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              const start = sidebarResizeStartRef.current;
              if (!start || event.buttons !== 1) return;
              setSidebarWidth(Math.max(220, Math.min(420, start.width + event.clientX - start.pointerX)));
            }}
            onPointerUp={() => { sidebarResizeStartRef.current = null; }}
            onPointerCancel={() => { sidebarResizeStartRef.current = null; }}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft') setSidebarWidth(width => Math.max(220, width - 16));
              if (event.key === 'ArrowRight') setSidebarWidth(width => Math.min(420, width + 16));
            }}
          />
          <nav className={`sidebar-context-tabs${isRemoteRepository ? "" : " single-context"}`} role="tablist" aria-label="Робочі контексти">
            <button type="button" role="tab" aria-selected={sidebarView === 'files'} className={sidebarView === 'files' ? 'active' : ''} onClick={() => setSidebarView('files')}>
              <Files size={15} /><span>Файли</span>
            </button>
            {isRemoteRepository && <>
              <button type="button" role="tab" aria-selected={sidebarView === 'git'} className={sidebarView === 'git' ? 'active' : ''} onClick={() => setSidebarView('git')}>
                <GitBranch size={15} /><span>Git</span>{workingTreeChanges.length > 0 && <span className="sidebar-context-count">{workingTreeChanges.length}</span>}
              </button>
              <button type="button" role="tab" aria-selected={sidebarView === 'history'} className={sidebarView === 'history' ? 'active' : ''} onClick={() => setSidebarView('history')}>
                <History size={15} /><span>Історія</span>
              </button>
            </>}
          </nav>
          {sidebarView === 'files' && <>
            <div className="sidebar-heading workspace-tree-heading">
              <div className="workspace-tree-heading-main">
                {isRemoteRepository && <WorkspaceBranchPicker owner={activeRepository.owner} repository={activeRepository.name} currentBranch={activeRepository.selectedBranch ?? activeRepository.defaultBranch} onSelectBranch={async branch => {
                  const token = readGitHubAccessToken();
                  if (!token) throw new Error('Авторизація GitHub відсутня.');
                  const repository = await new GitHubClient(token, activeRepository.owner, activeRepository.name).getRepository();
                  await connectGitHubRepository({ repository, branch });
                }} disabled={saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteFileLoadingPaths.size > 0} />}
              </div>
              <div className="sidebar-tree-actions">
                <WorkspaceCreateMenu onCreateNote={() => void createNote()} onCreateOffice={kind => void createOfficeDocument(kind)} disabled={saveState === 'loading'} />
                <button className="icon-button" aria-label="Створити папку" title="Створити вкладену папку" onClick={() => void createFolder()} disabled={saveState === 'loading'}><FolderPlus size={16} /></button>
                <button className="icon-button" aria-label="Імпортувати документ" title="Імпортувати файл в обрану папку" onClick={() => fileInputRef.current?.click()} disabled={saveState === 'loading'}><Upload size={16} /></button>
              </div>
            </div>
            <input ref={fileInputRef} className="workspace-file-input" type="file" accept={IMPORT_ACCEPT} aria-label="Файл для імпорту"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void importBinaryDocument(file);
              }}
            />
            <WorkspaceFileTree
              nodes={fileNodes}
              selectedPath={selectedFolderPath}
              activeDocumentId={activeTab ? workspaceTabDocumentId(activeTab) : null}
              onSelectFolder={setSelectedFolderPath}
              onOpenFile={openFileNode}
              onRename={node => void renameTreeNode(node)}
              onMove={(node, target) => void moveTreeNode(node, target)}
              onDelete={node => void deleteTreeNode(node)}
              disabled={saveState === 'loading' || saveState === 'saving' || workingTreeCommitting}
              loadingPaths={remoteFileLoadingPaths}
              changeStatusByPath={fileChangeStatusByPath}
            />
          </>}
          {sidebarView === 'git' && isRemoteRepository && <div className="sidebar-context-panel">
            <WorkingTreePanel changes={workingTreeChanges} loading={workingTreeLoading} error={workingTreeError} notice={workingTreeNotice} committing={workingTreeCommitting} onCommit={() => void createWorkingTreeCommit()} remoteChanges={remoteInspection?.changes} remoteHeadChanged={remoteInspection?.hasNewCommits} remoteChecked={Boolean(remoteInspection)} remoteChecking={remoteChecking} remoteError={remoteCheckError} onCheckRemote={() => void checkRemoteRepository()} onRefreshRemote={() => void refreshRemoteRepository()} onResolveRemoteChange={(change, resolution) => void resolveRemoteConflict(change, resolution)} resolvingRemoteChangeId={resolvingRemoteChangeId} />
          </div>}
          {sidebarView === 'history' && isRemoteRepository && <CommitHistoryDialog inline owner={activeRepository.owner} repository={activeRepository.name} branch={activeRepository.selectedBranch ?? activeRepository.defaultBranch} token={readGitHubAccessToken() ?? ''} refreshKey={commitHistoryRefreshKey} onClose={() => setSidebarView('files')} />}
        </aside>}
        <section className="document-area">
          <div className="document-tabs" role="tablist" aria-label="Відкриті документи">
            {workspace?.tabs.map(tab => {
              const documentId = workspaceTabDocumentId(tab); const isNote = workspaceTabDocumentType(tab) === 'note';
              const note = isNote ? notes.find(item => item.id === documentId) : null;
              const binary = !isNote ? binaryDocumentRecords[documentId] : null;
              const title = note?.title || binary?.title || tab.title || 'Без назви'; const inactive = tab.repositoryId !== activeRepositoryId;
              const tabRepository = workspace?.repositories.find(repository => repository.id === tab.repositoryId);
              const tabContextTitle = tabRepository
                ? `Репозиторій: ${tabRepository.owner}/${tabRepository.name}${inactive ? '. Неактивний репозиторій: синхронізація цієї вкладки недоступна, доки не перемкнетеся на нього.' : '.'}`
                : (inactive ? 'Репозиторій не активний. Синхронізація цієї вкладки недоступна.' : title);
              const hasUncommittedChanges = isNote
                ? Boolean(note && note.repositoryId !== LOCAL_REPOSITORY_ID && note.syncState !== 'clean')
                : Boolean(binary && binary.repositoryId !== LOCAL_REPOSITORY_ID && (binary.syncState !== 'clean' || binaryUiState[documentId]?.dirty));
              return <div ref={tab.id === workspace.activeTabId ? activeTabElementRef : undefined} className={`document-tab${tab.id === workspace.activeTabId ? ' active' : ''}${inactive ? ' inactive' : ''}`} key={tab.id}>
                <button role="tab" aria-selected={tab.id === workspace.activeTabId} onClick={() => {
                  const manager = managerRef.current;
                  manager?.selectTab(tab.id);
                  if (manager) persistWorkspace(manager);
                  if (isNote) { const selected = notes.find(item => item.id === documentId); if (selected) openNote(selected); }
                  else void openBinaryDocument(documentId);
                }} title={tabContextTitle}>{inactive && <LockKeyhole size={12} />}<span>{title}</span>{hasUncommittedChanges && <span className="tab-dirty-indicator" aria-label="Є незбережені зміни" title="Є незбережені зміни">•</span>}</button>
                <button className="tab-close" aria-label="Закрити вкладку" title={`Закрити ${title}`} onClick={() => closeTab(tab.id)}><X size={13} /></button>
              </div>;
            })}
          </div>
          {activeBinaryDocument && activeBinaryUi && <div className="document-header binary-document-header" aria-label="Дії з документом"><div className="document-actions">
            {activeBinaryHandler?.capabilities.edit && <button type="button" className="document-save-button" aria-label="Save" title={activeBinaryDocument.repositoryId === LOCAL_REPOSITORY_ID ? 'Зберегти документ локально' : 'Зберегти цей файл на GitHub'} disabled={(activeBinaryDocument.repositoryId !== LOCAL_REPOSITORY_ID && !activeBinaryUi.dirty && activeBinaryDocument.syncState === 'clean') || activeBinaryUi.saveState === 'saving' || workingTreeCommitting || (activeBinaryDocument.repositoryId !== LOCAL_REPOSITORY_ID && activeTab?.repositoryId !== activeRepositoryId)} onClick={() => requestBinarySave(activeBinaryDocument.id, activeBinaryDocument.repositoryId !== LOCAL_REPOSITORY_ID)}><Save size={15} />Save</button>}
            {activeBinaryDocument.repositoryId !== LOCAL_REPOSITORY_ID && <button type="button" className="document-save-button document-discard-button" aria-label="Discard локальні зміни" title="Відкинути локальні зміни й завантажити версію з GitHub" disabled={(activeBinaryDocument.syncState === 'clean' && !activeBinaryUi.dirty) || !activeBinaryDocument.baseSha || activeBinaryUi.saveState === 'saving' || workingTreeCommitting || activeTab?.repositoryId !== activeRepositoryId} onClick={() => void discardActiveDocument(activeBinaryDocument.id, 'binary')}><RotateCcw size={15} />Discard</button>}
            <DocumentActions
              onDownload={activeBinaryHandler?.capabilities.export ? () => {
                if (activeBinaryHandler.viewer === 'office' || activeBinaryHandler.viewer === 'html') {
                  setBinaryUiState(current => {
                    const state = current[activeBinaryDocument.id] ?? activeBinaryUi;
                    return { ...current, [activeBinaryDocument.id]: { ...state, downloadRequest: state.downloadRequest + 1 } };
                  });
                } else {
                  downloadDocument(activeBinaryDocument.content, activeBinaryDocument.title);
                }
              } : undefined}
              onPrint={activeBinaryHandler?.capabilities.print ? () => setBinaryUiState(current => {
                const state = current[activeBinaryDocument.id] ?? activeBinaryUi;
                return { ...current, [activeBinaryDocument.id]: { ...state, printRequest: state.printRequest + 1 } };
              }) : undefined}
            />
            <button className="icon-button delete-note-button" aria-label="Видалити документ" title="Видалити документ" onClick={() => void deleteActiveBinaryDocument()}><Trash2 size={16} /></button>
          </div></div>}
          {activeNote && <div className="document-header"><div className="document-title-wrap"><div className="breadcrumb" aria-label="Шлях до нотатки">{(activeNote.path?.split('/').filter(Boolean).slice(0, -1) ?? []).map((segment, index) => <span className="breadcrumb-folder" key={index}><span className="breadcrumb-separator">/</span><span className="breadcrumb-folder-name" title={segment}>{segment}</span></span>)}<span className="breadcrumb-separator">/</span><input className="document-title-input" aria-label="Назва нотатки" value={activeNote.title} onChange={event => updateActiveNote({ title: event.target.value })} placeholder="Без назви" /></div></div><div className="document-actions">
            {activeNote.repositoryId === LOCAL_REPOSITORY_ID
              ? <button type="button" className="document-save-button" aria-label="Save" title="Зберегти нотатку локально" disabled={workingTreeCommitting || saveState === 'saving'} onClick={() => void flushPendingNoteSaves()}><Save size={15} />Save</button>
              : <><button type="button" className="document-save-button" aria-label="Save" title="Зберегти цей файл на GitHub" disabled={activeNote.syncState === 'clean' || workingTreeCommitting || saveState === 'saving' || activeTab?.repositoryId !== activeRepositoryId} onClick={() => void saveActiveDocumentToGitHub(activeNote.id, 'note')}><Save size={15} />Save</button>
                <button type="button" className="document-save-button document-discard-button" aria-label="Discard локальні зміни" title="Відкинути локальні зміни й завантажити версію з GitHub" disabled={(activeNote.syncState === 'clean' && !dirtyNoteIds.current.has(activeNote.id) && !dirtyTitleNoteIds.current.has(activeNote.id)) || !activeNote.baseSha || workingTreeCommitting || saveState === 'saving' || activeTab?.repositoryId !== activeRepositoryId} onClick={() => void discardActiveDocument(activeNote.id, 'note')}><RotateCcw size={15} />Discard</button></>}
            <DocumentActions onDownload={() => downloadDocument(new Blob([activeNote.content], { type: 'text/markdown;charset=utf-8' }), `${activeNote.title || 'Без назви'}.md`)} onPrint={() => { void printMarkdownDocument(activeNote.content, activeNote.title || 'Без назви').catch(error => setStorageError(error instanceof Error ? error.message : 'Не вдалося надрукувати нотатку.')); }} />
<button className="icon-button delete-note-button" aria-label="Видалити нотатку" title="Видалити нотатку" onClick={() => void deleteActiveNote()}><Trash2 size={16} /></button><button className="attachment-button" type="button" aria-label="Вкладені файли" title="Керувати вкладеними файлами нотатки" onClick={() => setAttachmentsNoteId(activeNote.id)}><Paperclip size={16} />Вкладені файли</button>
          </div></div>}
          <div className="workspace-document-stack">
            {workspace?.tabs.filter(tab => workspaceTabDocumentType(tab) === 'binary').map(tab => {
              const documentId = workspaceTabDocumentId(tab); const document = binaryDocumentRecords[documentId]; if (!document) return null;
              const target = resolveDocumentOpenTarget(document.title, document.mediaType);
              const { viewer, capabilities } = target.handler;
              const ui = binaryUiState[documentId] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 };
              const active = tab.id === workspace.activeTabId; const save = async (content: Blob) => {
                try {
                  await saveBinaryDocument(documentId, content);
                } catch (error) {
                  pendingBinaryGitHubSaveRef.current.delete(documentId);
                  throw error;
                }
                if (pendingBinaryGitHubSaveRef.current.delete(documentId)) await saveActiveDocumentToGitHub(documentId, 'binary');
              };
              const dirty = (value: boolean) => setBinaryUiState(current => ({ ...current, [documentId]: { ...(current[documentId] ?? ui), dirty: value } }));
              const error = (value: Error) => setStorageError(value.message);
              return <div key={`${tab.id}:${document.updatedAt}`} className="workspace-document-panel" style={{ display: active ? 'flex' : 'none' }} aria-hidden={!active}>
                {viewer === 'image' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження переглядача зображень…</div>}><ImageDocumentViewer document={document} /></Suspense>
                  : viewer === 'pdf' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження переглядача PDF…</div>}><PdfDocumentViewer document={document} printRequest={ui.printRequest} /></Suspense>
                    : viewer === 'html' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження редактора HTML…</div>}><HtmlDocumentViewer document={document} editable={capabilities.edit} theme={preferences.theme === 'system' ? 'auto' : preferences.theme === 'black' ? 'dark' : preferences.theme} onSave={save} onDirtyChange={dirty} onError={error} printRequest={ui.printRequest} downloadRequest={ui.downloadRequest} saveRequest={binarySaveRequests[documentId] ?? 0} onSaveRequestHandled={() => setBinarySaveRequests(current => ({ ...current, [documentId]: 0 }))} /></Suspense>
                      : viewer === 'office' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження редактора документа…</div>}><OfficeDocumentViewer document={document} editable={capabilities.edit} onSave={save} onDirtyChange={dirty} onError={error} printRequest={ui.printRequest} downloadRequest={ui.downloadRequest} saveRequest={binarySaveRequests[documentId] ?? 0} onSaveRequestHandled={() => setBinarySaveRequests(current => ({ ...current, [documentId]: 0 }))} /></Suspense>
                        : <div className="unsupported-document-viewer" role="status">
                          <strong>{document.title}</strong>
                          <p>Перегляд цього формату поки не підтримується. Оригінальний файл можна завантажити.</p>
                        </div>}
              </div>;
            })}
            {activeNote && <div className="workspace-document-panel"><EditorWorkspace documentId={activeNote.id} editorStates={editorStatesRef.current} backlinks={activeBacklinks} onOpenBacklink={openBacklink} onOpenWorkspaceLink={openWorkspaceLink} linkSuggestions={workspaceLinkSuggestions} scrollPosition={scrollPositionsRef.current.get(activeNote.id)} onScrollPositionChange={handleScrollPositionChange} mode={mode} onModeChange={setMode}
                lineWrapping={preferences.lineWrapping} lineNumbersEnabled={preferences.lineNumbers}
                fontSize={preferences.editorFontSize} outlineOpenByDefault={preferences.outlineOpenByDefault}
                minimapOpenByDefault={preferences.minimapOpenByDefault}
                content={activeNote.content} onContentChange={handleEditorContentChange} onAddImage={addImageToNote} resolveAttachment={resolveNoteAttachment} notePath={activeNote.path ?? ''} resolveWorkspaceImage={resolveWorkspaceImage} searchNavigation={searchNavigation?.documentId === activeNote.id ? searchNavigation : undefined} /></div>}
            {!activeNote && !activeBinaryDocument && <div className="empty-workspace" role="region" aria-labelledby="empty-workspace-title">
              <div className="empty-workspace-content">
                <div className="empty-workspace-icon" aria-hidden="true"><FilePlus2 size={22} /></div>
                <h2 id="empty-workspace-title">Немає відкритого документа</h2>
                <p>Оберіть файл у списку або створіть нову нотатку.</p>
                <button type="button" className="empty-workspace-create" onClick={() => void createNote()} disabled={saveState === 'loading'}>
                  <Plus size={16} />Створити нотатку
                </button>
              </div>
            </div>}
          </div>
        </section>
      </div>

      {githubConnectionOpen && <GitHubConnectionDialog onConnect={connectGitHubRepository} onSelectLocal={selectLocalWorkspace} onClose={() => setGithubConnectionOpen(false)} />}
      {workspaceDialog && <WorkspaceActionDialog key={workspaceDialog.id} request={workspaceDialog} onResolve={resolveWorkspaceDialog} />}
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
      {settingsOpen && <SettingsDialog preferences={preferences} onChange={updatePreferences} onClose={() => setSettingsOpen(false)} />}
      {activeNote && attachmentsNoteId === activeNote.id && <NoteAttachmentsDialog key={activeNote.id} noteId={activeNote.id} noteTitle={activeNote.title} onClose={() => setAttachmentsNoteId(null)} />}
      {searchOpen && <Suspense fallback={<div className="workspace-search-loading" role="status">Завантаження пошуку…</div>}><SearchDialog notes={notes} onClose={() => setSearchOpen(false)} onOpenResult={result => {
        setSearchOpen(false);
        if (result.documentType === 'note') {
          const note = notes.find(item => item.id === result.documentId);
          if (note) {
            openNote(note);
            setMode(current => current === 'preview' ? 'source' : current);
            setSearchNavigation({
              id: ++searchNavigationSequenceRef.current,
              documentId: note.id,
              ranges: result.matchRanges,
            });
          }
        } else {
          void openBinaryDocument(result.documentId);
        }
      }} /></Suspense>}
    </main>
  );
}
