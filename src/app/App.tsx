import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './AppShell';
import { AppHeader } from './AppHeader';
import { AppSidebar } from './AppSidebar';
import { AppOverlays } from './AppOverlays';
import { AppWorkspace } from './AppWorkspace';
import { Copy } from 'lucide-react';
import type { EditorState } from '@codemirror/state';
import type { DocumentScrollPosition } from '../modules/editor/navigation/scroll-position';
import { createOfficeDocumentBlob } from '../modules/documents/create-office-document';
import { findBacklinks } from '../modules/editor/backlinks';
import type { EditorMode } from '../modules/editor/types';
import type { SearchMatchRange } from '../modules/search/search-query';
import { database, settingsStore, workspaceStore } from '../infrastructure/storage/database';
import { DEFAULT_PREFERENCES, type AppPreferences } from '../modules/settings/preferences';
import type { WorkspaceActionDialogRequest, WorkspaceActionDialogResult, WorkspaceActionDialogProgressRequest } from '../modules/workspace/WorkspaceActionDialog';
import type { GitHubRepositorySelection } from '../modules/github/GitHubConnectionDialog';
import type { BinaryDocumentRecord, DocumentRecord } from '../core/domain/document-source';
import type { WorkspaceSnapshot } from '../core/domain/workspace';
import type { ApplicationStartupResult } from './controllers/application-startup';
import { createRemoteRepositoryManifest } from '../core/domain/remote-manifest';
import { binaryDocumentSource, documentSource } from '../infrastructure/storage/local-document-source';
import { cacheRemoteMarkdownLinkRewrites, cacheRemoteWorkspaceFile, workspaceFileSystem } from '../infrastructure/storage/local-workspace-file-system';
import { resolveRemoteWorkspaceConflict } from '../infrastructure/storage/remote-workspace-conflicts';
import { resolveLocalWorkspaceImage } from '../infrastructure/storage/local-workspace-image-resolver';
import { downloadRemoteWorkspaceImage } from '../infrastructure/github/remote-workspace-image-resolver';
import { isWorkspaceSystemFile, parentWorkspacePath, resolveWorkspaceLinkPath, validateWorkspaceName, workspacePathName, type WorkspaceFileNode } from '../core/domain/workspace-file-system';
import { readWorkingTree } from '../infrastructure/storage/local-working-tree';
import type { RemoteRepositoryInspection } from '../core/domain/remote-repository';
import { getImportableDocumentExtensions, canImportDocument, resolveDocumentOpenTarget } from '../core/domain/document-opening';
import { noteAttachmentStore } from '../infrastructure/storage/local-note-attachment-store';
import { compressImage } from '../modules/attachments/image-compress';
import { downloadDocument } from '../modules/documents/document-download';
import { printMarkdownDocument } from '../modules/documents/markdown-print';
import { workspaceTabDocumentId, workspaceTabDocumentType } from '../core/domain/workspace';
import { DEMONSTRATION_NOTE_CONTENT, DEMONSTRATION_NOTE_TITLE } from './welcome-note';

import { base64ToBytes, GitHubApiError, GitHubClient, type GitHubUser } from '../infrastructure/github/github-client';
import { commitWorkspaceDocument } from '../infrastructure/github/commit-working-tree';
import { executeWorkingTreeCommit } from './services/execute-working-tree-commit';
import { createGitHubRepositoryManifest, downloadGitHubRepositoryFile, readGitHubRepositoryManifest } from '../infrastructure/github/github-repository-loader';
import { persistRemoteManifestWorkspace, remoteManifestStore } from '../infrastructure/storage/remote-manifest-store';
import { createDefaultRemoteWorkspaceSyncDependencies } from './controllers/remote-workspace-sync-controller';
import { announceGitNotesLogout, clearGitHubAccessToken, GITHUB_REPOSITORY_PICKER_PENDING_KEY, readGitHubAccessToken } from '../infrastructure/github/github-session';
import { releaseActiveGitHubAccount } from '../infrastructure/github/github-active-account';
import { clearGitNotesBrowserData } from '../infrastructure/storage/logout-cleanup';
import { useRemoteOpen } from './hooks/useRemoteOpen';
import { useWorkingTree } from './hooks/useWorkingTree';
import { useWorkspaceSession } from './hooks/useWorkspaceSession';
import { useDocumentSave } from './hooks/useDocumentSave';
import { useApplicationController } from './hooks/useApplicationController';
import { scanRemoteMarkdownLinkRewrites, isRemoteMarkdownPath, type RemoteMarkdownLinkRewrite, type RemoteMarkdownLinkRewriteProgress } from './services/scan-remote-markdown-link-rewrites';
import './app.css';

const LOCAL_REPOSITORY_ID = 'local-workspace';
const INITIAL_CONTENT = '# Демонстраційна вкладка\n\nЦе демонстраційний документ GitNotes. Тут можна спробувати редагування Markdown і перегляд документа.\n\n**Цю вкладку можна безпечно закрити.** Вона не містить ваших даних і не впливає на інші документи.\n\n- Source: редагування Markdown\n- Live: Source і Preview поруч із синхронізованою прокруткою\n- Preview: режим читання';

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
  const [linkRewriteProgress, setLinkRewriteProgressState] = useState<WorkspaceActionDialogProgressRequest | null>(null);
  const linkRewriteProgressSequenceRef = useRef(0);
  const [attachmentsNoteId, setAttachmentsNoteId] = useState<string | null>(null);
  const [notes, setNotes] = useState<DocumentRecord[]>([]);
  const [fileNodes, setFileNodes] = useState<WorkspaceFileNode[]>([]);
  const workingTree = useWorkingTree();
  const {
    changes: workingTreeChanges,
    loading: workingTreeLoading,
    error: workingTreeError,
    setError: setWorkingTreeError,
    committing: workingTreeCommitting,
    notice: workingTreeNotice,
    setNotice: setWorkingTreeNotice,
    refresh: refreshWorkingTree,
    cancelRefresh: cancelWorkingTreeRefresh,
    reset: resetWorkingTree,
  } = workingTree;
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
  const workspaceSession = useWorkspaceSession();
  const { workspace, activeTab, activeRepositoryId, activeRepository } = workspaceSession;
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
  const documentSave = useDocumentSave();
  const {
    saveState,
    setSaveState,
    dirtyNoteIds,
    dirtyTitleNoteIds,
    markContentDirty,
    markTitleDirty,
    clearDirty,
    scheduleAutosave,
    flushSave,
  } = documentSave;
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const logoutInProgressRef = useRef(false);
  const activeNoteIdRef = useRef<string | null>(null);
  const editorStatesRef = useRef(new Map<string, EditorState>());
  const scrollPositionsRef = useRef(new Map<string, DocumentScrollPosition>());
  const workspaceDialogResolverRef = useRef<((result: WorkspaceActionDialogResult) => void) | null>(null);
  const workspaceDialogSequenceRef = useRef(0);
  const refreshRemoteDocumentRef = useRef<((documentId: string, documentType: 'note' | 'binary', repositoryId: string, branch: string, sequence: number, preferredChoice?: 'local' | 'remote') => Promise<void>) | null>(null);
  const inspectRemoteRepositoryRef = useRef<(() => Promise<void>) | null>(null);
  const remoteOpen = useRemoteOpen();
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
  const binaryHandlers = useMemo(() => Object.fromEntries(
    Object.values(binaryDocumentRecords).map(document => [document.id, resolveDocumentOpenTarget(document.title, document.mediaType).handler]),
  ), [binaryDocumentRecords]);
  const activeBinaryHandler = activeBinaryDocument ? binaryHandlers[activeBinaryDocument.id] ?? null : null;
  const activeBinaryUi = activeBinaryDocument
    ? binaryUiState[activeBinaryDocument.id] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 }
    : null;
  const fileChangeStatusByPath = useMemo(() => {
    const statuses: Record<string, 'M' | 'A' | 'R'> = {};
    for (const change of workingTreeChanges) {
      if (change.kind === 'added') statuses[change.path] = 'A';
      else if (change.kind === 'renamed') statuses[change.path] = 'R';
      else if (change.kind === 'modified') statuses[change.path] = 'M';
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

  const persistWorkspace = useCallback(() => workspaceSession.persistCurrentWorkspace({
    skip: logoutInProgressRef.current,
    onError: error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти стан робочого простору.'),
  }), [workspaceSession.persistCurrentWorkspace]);

  useEffect(() => {
    if (activeRepository.id === LOCAL_REPOSITORY_ID || typeof activeRepository.isPrivate === 'boolean') return;
    const token = readGitHubAccessToken();
    if (!token) return;
    let cancelled = false;
    void new GitHubClient(token, activeRepository.owner, activeRepository.name).getRepository()
      .then(repository => {
        if (cancelled) return;
        const current = workspace?.repositories.find(item => item.id === activeRepository.id);
        if (current) {
          workspaceSession.commands.registerRepository({ ...current, isPrivate: repository.private });
          persistWorkspace();
        }
      })
      .catch(() => { /* Keep visibility unknown when GitHub metadata is unavailable. */ });
    return () => { cancelled = true; };
  }, [activeRepository.id, activeRepository.isPrivate, activeRepository.name, activeRepository.owner, persistWorkspace]);


  const refreshFileNodes = useCallback(async (repositoryId = activeRepositoryId) => {
    setFileNodes(await listWorkspaceTree(repositoryId));
  }, [activeRepositoryId]);

  useEffect(() => {
    remoteOpen.invalidate();
  }, [activeRepositoryId]);

  useEffect(() => {
    if (activeRepositoryId === LOCAL_REPOSITORY_ID) {
      resetWorkingTree();
      return;
    }
    const timer = window.setTimeout(() => {
      void refreshWorkingTree(() => readWorkingTree(activeRepositoryId, notes)).catch(() => undefined);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      cancelWorkingTreeRefresh();
    };
  }, [activeRepositoryId, notes, fileNodes, binaryDocumentRecords, binaryUiState, refreshWorkingTree, cancelWorkingTreeRefresh, resetWorkingTree]);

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

  const setLinkRewriteProgress = useCallback((progress: RemoteMarkdownLinkRewriteProgress | null) => {
    if (!progress) {
      setLinkRewriteProgressState(null);
      return;
    }
    setLinkRewriteProgressState(current => ({
      id: current?.id ?? ++linkRewriteProgressSequenceRef.current,
      type: 'progress',
      title: 'Перевірка посилань',
      message: 'Перевіряю віддалені Markdown-файли. Переміщення ще не застосовано.',
      completed: progress.completed,
      total: progress.total,
      currentPath: progress.path,
    }));
  }, []);

  const resolveWorkspaceDialog = useCallback((result: WorkspaceActionDialogResult) => {
    const resolve = workspaceDialogResolverRef.current;
    workspaceDialogResolverRef.current = null;
    setWorkspaceDialog(null);
    resolve?.(result);
  }, []);

  const openNote = useCallback((note: DocumentRecord) => {
    remoteOpen.invalidate();
    if (!workspace) return;
    const snapshot = workspace;
    const repository = snapshot.repositories.find(item => item.id === note.repositoryId);
    const existing = snapshot.tabs.find(tab => workspaceTabDocumentType(tab) === 'note' && workspaceTabDocumentId(tab) === note.id);
    const branch = existing?.branch ?? repository?.selectedBranch ?? repository?.defaultBranch ?? 'main';
    workspaceSession.commands.openTab(tabForNote(note, branch));
    persistWorkspace();
    const sequence = remoteOpen.beginOperation();
    startupRemoteTabRef.current = `note:${note.id}:${branch}`;
    void refreshRemoteDocumentRef.current?.(note.id, 'note', note.repositoryId, branch, sequence);
  }, [persistWorkspace, workspace, workspaceSession.commands]);

  const openBacklink = useCallback((noteId: string) => {
    const note = notes.find(item => item.id === noteId);
    if (note) openNote(note);
  }, [notes, openNote]);

  const startupDependencies = useMemo(() => ({
    ensureWorkspaceFolders: async () => {
      await Promise.all(['Notes', 'Documents'].map(name => ensureWorkspaceFolder(LOCAL_REPOSITORY_ID, name)));
    },
    loadNotes: async () => {
      const documentMetas = await documentSource.list();
      return Promise.all(documentMetas.map(async meta => ({
        ...meta,
        ...await documentSource.read(meta.id),
      })));
    },
    loadWorkspace: () => workspaceStore.get(),
    loadBinaryMetadata: () => binaryDocumentSource.list(),
    loadPreferences: () => settingsStore.get(),
    createWelcomeNote: () => makeNote(DEMONSTRATION_NOTE_TITLE, INITIAL_CONTENT),
    updateWelcomeNote: async (note: DocumentRecord, title: string, content: string) => {
      const updatedAt = Math.max(Date.now(), note.updatedAt + 1);
      const updated = await database.notes.update(note.id, { title, content, updatedAt });
      if (!updated) throw new Error('Не вдалося оновити демонстраційну нотатку.');
      return { ...note, title, content, updatedAt };
    },
    createDocument: async (note: DocumentRecord) => { await workspaceFileSystem.createDocument(note, note.path!); },
    listWorkspaceTree,
    readBinaryDocument: (documentId: string) => binaryDocumentSource.read(documentId),
    persistWorkspace: () => workspaceSession.persistCurrentWorkspace({
      onError: error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти стан робочого простору.'),
    }),
  }), [workspaceSession.persistCurrentWorkspace]);

  const handleStartupPreferencesLoaded = useCallback((loadedPreferences: AppPreferences) => {
    setPreferences(loadedPreferences);
    setMode(loadedPreferences.defaultMode);
    setSidebarOpen(loadedPreferences.rememberSidebarState ? loadedPreferences.sidebarOpen : true);
  }, []);
  const handleStartupLoaded = useCallback((result: ApplicationStartupResult) => {
    setNotes(result.notes);
    setFileNodes(result.fileNodes);
    setBinaryDocumentRecords(result.binaryDocumentRecords);
  }, []);
  const handleStartupError = useCallback((error: unknown) => {
    setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити локальне сховище.');
    setSaveState('error');
  }, [setSaveState]);
  const handleStartupComplete = useCallback(() => setSaveState('saved'), [setSaveState]);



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

    return scheduleAutosave(
      pendingNotes,
      async note => {
        if (dirtyNoteIds.current.has(note.id)) await documentSource.write(note.id, note.content, note.baseSha);
        if (dirtyTitleNoteIds.current.has(note.id)) await documentSource.rename(note.id, note.title);
      },
      savedNote => {
        const currentNote = notes.find(note => note.id === savedNote.id);
        if (currentNote?.updatedAt === savedNote.updatedAt) clearDirty(savedNote.id);
        setStorageError(null);
      },
      error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти нотатку.'),
    );
  }, [clearDirty, dirtyNoteIds, dirtyTitleNoteIds, notes, saveState, scheduleAutosave]);

  const updateActiveNote = useCallback((updates: Partial<Pick<DocumentRecord, 'title' | 'content'>>) => {
    if (!activeNote) return;
    if (updates.content !== undefined) markContentDirty(activeNote.id);
    if (updates.title !== undefined) markTitleDirty(activeNote.id);
    setNotes(current => current.map(note => note.id === activeNote.id
      ? { ...note, ...updates, syncState: note.syncState === 'conflict' ? 'conflict' : note.path ? 'dirty' : 'local', updatedAt: Date.now() }
      : note));
    if (updates.title !== undefined && workspace?.tabs.some(tab => tab.id === `note:${activeNote.id}`)) {
      workspaceSession.commands.updateTab(`note:${activeNote.id}`, { title: updates.title || 'Без назви' });
      persistWorkspace();
    }
  }, [activeNote, markContentDirty, markTitleDirty, persistWorkspace, workspace, workspaceSession.commands]);

  const createNote = useCallback(async () => {
    if (saveState === 'loading') return;
    const enteredName = await requestWorkspacePrompt({
      title: 'Створити нотатку',
      label: 'Назва файлу',
      initialValue: '',
      placeholder: 'Назва нотатки або назва.md',
      details: `Розташування: ${selectedFolderPath || 'Корінь робочого простору'}`,
      confirmLabel: 'Створити',
    });
    if (enteredName === null) return;
    try {
      const safeName = validateWorkspaceName(enteredName);
      const fileName = /\.md$/i.test(safeName) ? safeName : `${safeName}.md`;
      const title = fileName.replace(/\.md$/i, '');
      const path = selectedFolderPath ? `${selectedFolderPath}/${fileName}` : fileName;
      const note = { ...makeNote(title, '', selectedFolderPath, activeRepositoryId), path };
      await workspaceFileSystem.createDocument(note, path);
      setNotes(current => [note, ...current]);
      await refreshFileNodes();
      openNote(note);
      setMode('source');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося створити нотатку.');
    }
  }, [activeRepositoryId, openNote, refreshFileNodes, requestWorkspacePrompt, saveState, selectedFolderPath]);

  const flushPendingNoteSaves = useCallback(async () => {
    const pending = notesRef.current.filter(note => dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id));
    await flushSave(
      pending,
      async note => {
        if (dirtyNoteIds.current.has(note.id)) await documentSource.write(note.id, note.content, note.baseSha);
        if (dirtyTitleNoteIds.current.has(note.id)) await documentSource.rename(note.id, note.title);
      },
      note => clearDirty(note.id),
    );
  }, [clearDirty, dirtyNoteIds, dirtyTitleNoteIds, flushSave]);

  const repositoryControllerDependencies = useMemo(() => ({
    getWorkspace: () => workspace,
    getAccessToken: readGitHubAccessToken,
    flushPendingNoteSaves,
    prepareRepositoryHead: async (repositoryId: string, selection: GitHubRepositorySelection, existing: WorkspaceSnapshot['repositories'][number] | undefined) => {
      const repository = selection.repository;
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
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
      return baselineManifest && baselineManifest.headSha !== currentManifest.headSha
        ? (existing?.lastKnownHead ?? baselineManifest.headSha)
        : currentManifest.headSha;
    },
    loadNotes: async () => {
      const metas = await documentSource.list();
      return Promise.all(metas.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
    },
    setNotes,
    setSidebarView,
    setSelectedFolderPath,
    refreshFileNodes,
    persistWorkspace,
    clearRemoteInspection: () => {
      setRemoteInspection(null);
      setRemoteCheckError(null);
    },
    clearStorageError: () => setStorageError(null),
    closeRepositoryPicker: () => setGithubConnectionOpen(false),
  }), [workspace, flushPendingNoteSaves, setNotes, setSidebarView, setSelectedFolderPath, refreshFileNodes, persistWorkspace]);

  const logoutControllerDependencies = useMemo(() => ({
    localRepositoryId: LOCAL_REPOSITORY_ID,
    getState: () => ({
      saveState,
      binaryUiState,
      workingTreeCommitting,
      remoteChecking,
      remoteOpenLoadingCount: remoteOpen.loadingPaths.size,
      logoutInProgress: logoutInProgressRef.current,
      githubConnectionOpen,
      workspace,
      notes,
    }),
    listBinaryDocuments: () => binaryDocumentSource.list(),
    readWorkingTree: (repositoryId: string, currentNotes: DocumentRecord[]) => readWorkingTree(repositoryId, currentNotes),
    countAttachments: () => database.noteAttachments.count(),
    requestConfirmation: (options: { title: string; message: string; details: string; confirmLabel: string; danger: boolean; warning: boolean }) => requestWorkspaceConfirmation(options),
    setStorageError,
    setLogoutInProgress: (value: boolean) => {
      logoutInProgressRef.current = value;
      setLogoutInProgress(value);
    },
    lockDatabaseWrites: () => database.lockWrites(),
    unlockDatabaseWrites: () => database.unlockWrites(),
    invalidatePendingSave: () => documentSave.invalidatePendingSave(),
    invalidateRemoteOpen: () => remoteOpen.invalidate(),
    announceLogout: announceGitNotesLogout,
    clearBrowserData: clearGitNotesBrowserData,
    clearAccessToken: () => {
      clearGitHubAccessToken();
      releaseActiveGitHubAccount();
    },
    closeDatabase: () => database.close(),
    redirectToLogin: () => window.location.replace('/'),
  }), [
    saveState, binaryUiState, workingTreeCommitting, remoteChecking, remoteOpen.loadingPaths,
    githubConnectionOpen, workspace, notes, requestWorkspaceConfirmation,
    documentSave.invalidatePendingSave, remoteOpen.invalidate,
  ]);

  const remoteDocumentRefreshDependencies = useMemo(() => ({
    getWorkspace: () => workspace,
    getNotes: () => notesRef.current,
    getBinaryDocuments: () => binaryDocumentRecords,
    getBinaryUiState: () => binaryUiState,
    dirtyNoteIds: dirtyNoteIds.current,
    dirtyTitleNoteIds: dirtyTitleNoteIds.current,
    deleteEditorState: (id: string) => editorStatesRef.current.delete(id),
    deleteScrollPosition: (id: string) => scrollPositionsRef.current.delete(id),
    commands: workspaceSession.commands,
    getAccessToken: readGitHubAccessToken,
    createClient: (token: string, owner: string, repository: string) => new GitHubClient(token, owner, repository),
    readNote: async (id: string) => {
      const meta = (await documentSource.list()).find(item => item.id === id);
      return meta ? { ...meta, ...await documentSource.read(id) } : null;
    },
    readBinaryDocumentIfPresent: async (id: string) => {
      const metadata = await binaryDocumentSource.list();
      return metadata.some(item => item.id === id) ? binaryDocumentSource.read(id) : null;
    },
    getBaseline: (id: string) => database.remoteFiles.where('documentId').equals(id).first(),
    downloadRemoteFile: downloadGitHubRepositoryFile,
    createManifest: createGitHubRepositoryManifest,
    persistManifest: persistRemoteManifestWorkspace,
    resolveConflict: resolveRemoteWorkspaceConflict,
    requestVersionChoice: requestWorkspaceVersionChoice,
    flushPendingNoteSaves,
    persistWorkspace: () => { void persistWorkspace(); },
    refreshFileNodes,
    isLatest: remoteOpen.isLatest,
    setNotes,
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    setStorageError,
  }), [
    workspace, binaryDocumentRecords, binaryUiState, workspaceSession.commands,
    requestWorkspaceVersionChoice, flushPendingNoteSaves, persistWorkspace,
    refreshFileNodes, remoteOpen.isLatest, setNotes, setBinaryDocumentRecords, setBinaryUiState,
  ]);

  const remoteWorkspaceSyncDependencies = useMemo(() => ({
    ...createDefaultRemoteWorkspaceSyncDependencies(),
    getContext: () => ({
      activeRepositoryId,
      activeRepository,
      workspace,
      notes: notesRef.current,
      binaryDocuments: binaryDocumentRecords,
      binaryUiState,
      remoteInspection,
      remoteChecking,
      saveState,
    }),
    getAccessToken: readGitHubAccessToken,
    readNotes: async () => {
      const metadata = await documentSource.list();
      return Promise.all(metadata.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
    },
    readBinaryDocuments: async () => {
      const metadata = await binaryDocumentSource.list();
      return Promise.all(metadata.map(item => binaryDocumentSource.read(item.id)));
    },
    flushPendingNoteSaves,
    commands: workspaceSession.commands,
    deleteEditorState: (id: string) => editorStatesRef.current.delete(id),
    deleteScrollPosition: (id: string) => scrollPositionsRef.current.delete(id),
    dirtyNoteIds: dirtyNoteIds.current,
    dirtyTitleNoteIds: dirtyTitleNoteIds.current,
    persistWorkspace: () => { void persistWorkspace(); },
    refreshFileNodes,
    requestConfirmation: requestWorkspaceConfirmation,
    setNotes,
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    setRemoteInspection,
    setRemoteChecking,
    setResolvingRemoteChangeId,
    setRemoteCheckError,
    setWorkingTreeNotice,
    setWorkingTreeError,
    setStorageError,
  }), [
    activeRepositoryId, activeRepository, workspace, binaryDocumentRecords, binaryUiState,
    remoteInspection, remoteChecking, saveState, flushPendingNoteSaves, workspaceSession.commands,
    persistWorkspace, refreshFileNodes, requestWorkspaceConfirmation,
  ]);

  const treeOperationsDependencies = useMemo(() => ({
    getContext: () => ({
      activeRepositoryId,
      fileNodes,
      notes,
      binaryDocuments: binaryDocumentRecords,
      binaryUiState,
      dirtyNoteIds: dirtyNoteIds.current,
      dirtyTitleNoteIds: dirtyTitleNoteIds.current,
      saveState,
      workspace,
      attachmentsNoteId,
      selectedFolderPath,
    }),
    requestPrompt: requestWorkspacePrompt,
    requestConfirmation: requestWorkspaceConfirmation,
    flushPendingNoteSaves,
    invalidatePendingSave: documentSave.invalidatePendingSave,
    createFolder: (repositoryId: string, parentPath: string, name: string) => workspaceFileSystem.createFolder(repositoryId, parentPath, name),
    rename: (repositoryId: string, path: string, name: string) => workspaceFileSystem.rename(repositoryId, path, name),
    move: (repositoryId: string, path: string, targetParentPath: string) => workspaceFileSystem.move(repositoryId, path, targetParentPath),
    remove: (repositoryId: string, path: string) => workspaceFileSystem.remove(repositoryId, path),
    prepareRemoteMarkdownLinkRewrite: async (repositoryId: string) => {
      if (repositoryId === LOCAL_REPOSITORY_ID) return null;
      if (!activeRepository || activeRepository.id !== repositoryId) throw new Error('Активний GitHub-репозиторій змінився. Повторіть переміщення.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const manifest = await remoteManifestStore.get(repositoryId, branch);
      if (!manifest) throw new Error('Manifest гілки відсутній. Оновіть дерево GitHub перед переміщенням.');
      const baselines = await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray();
      const materializedPaths = new Set(baselines.map(file => file.path));
      const candidateCount = manifest.files.filter(file => file.kind === 'note' && isRemoteMarkdownPath(file.path) && !materializedPaths.has(file.path)).length;
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
      return {
        candidateCount,
        scan: (pathChanges: ReadonlyMap<string, string>, onProgress: (progress: RemoteMarkdownLinkRewriteProgress) => void) =>
          scanRemoteMarkdownLinkRewrites(manifest.files, materializedPaths, pathChanges, {
            readTextBlob: async sha => new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes((await client.getBlobBase64(sha)).contentBase64)),
          }, onProgress),
        apply: (rewrites: RemoteMarkdownLinkRewrite[]) => cacheRemoteMarkdownLinkRewrites(repositoryId, rewrites, manifest.files),
      };
    },
    setLinkRewriteProgress,
    setStorageNotice,
    readNotes: async () => {
      const metadata = await documentSource.list();
      return Promise.all(metadata.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
    },
    commands: workspaceSession.commands,
    deleteEditorState: (id: string) => { editorStatesRef.current.delete(id); },
    deleteScrollPosition: (id: string) => { scrollPositionsRef.current.delete(id); },
    persistWorkspace: () => { void persistWorkspace(); },
    refreshFileNodes,
    setNotes,
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    setAttachmentsNoteId,
    setSelectedFolderPath,
    setStorageError,
  }), [
    activeRepositoryId, activeRepository, fileNodes, notes, binaryDocumentRecords, binaryUiState,
    dirtyNoteIds, dirtyTitleNoteIds, saveState, workspace, attachmentsNoteId, selectedFolderPath,
    requestWorkspacePrompt, requestWorkspaceConfirmation, flushPendingNoteSaves,
    documentSave.invalidatePendingSave, workspaceSession.commands, persistWorkspace, refreshFileNodes,
    setLinkRewriteProgress, setStorageNotice,
  ]);

  const binaryDocumentOperationsDependencies = useMemo(() => ({
    localRepositoryId: LOCAL_REPOSITORY_ID,
    getContext: () => ({
      saveState,
      activeRepositoryId,
      activeRepository,
      selectedBranch: activeRepository.selectedBranch,
      defaultBranch: activeRepository.defaultBranch,
      selectedFolderPath,
      binaryDocuments: binaryDocumentRecords,
      activeDocument: activeBinaryDocument,
      workingTreeCommitting,
    }),
    createOfficeDocumentBlob,
    requestPrompt: requestWorkspacePrompt,
    validateName: validateWorkspaceName,
    canImport: canImportDocument,
    listFolder: (repositoryId: string, path: string) => workspaceFileSystem.list(repositoryId, path),
    createBinaryDocument: (document: BinaryDocumentRecord, path: string) => workspaceFileSystem.createBinaryDocument(document, path),
    readBinaryDocument: (id: string) => binaryDocumentSource.read(id),
    writeBinaryDocument: (id: string, content: Blob) => binaryDocumentSource.write(id, content),
    removeWorkspaceFile: (repositoryId: string, path: string) => workspaceFileSystem.remove(repositoryId, path),
    removeBinaryDocument: (id: string) => binaryDocumentSource.remove(id),
    refreshFileNodes,
    requestConfirmation: requestWorkspaceConfirmation,
    openTab: workspaceSession.commands.openTab,
    closeTab: workspaceSession.commands.closeTab,
    persistWorkspace: () => { void persistWorkspace(); },
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    setStorageError,
  }), [
    saveState, activeRepositoryId, activeRepository, selectedFolderPath, binaryDocumentRecords,
    activeBinaryDocument, workingTreeCommitting, refreshFileNodes, requestWorkspaceConfirmation,
    workspaceSession.commands, persistWorkspace,
  ]);

  const githubCommitWorkflowsDependencies = useMemo(() => ({
    getContext: () => ({
      localRepositoryId: LOCAL_REPOSITORY_ID,
      workspace,
      activeRepositoryId,
      activeRepository,
      notes: notesRef.current,
      binaryDocuments: binaryDocumentRecords,
      binaryUiState,
      saveState,
      workingTreeCommitting,
    }),
    getAccessToken: readGitHubAccessToken,
    createClient: (token: string, owner: string, repository: string) => new GitHubClient(token, owner, repository),
    flushPendingNoteSaves,
    readNote: async (id: string) => {
      const metadata = (await documentSource.list()).find(item => item.id === id);
      return metadata ? { ...metadata, ...await documentSource.read(id) } : null;
    },
    readBinaryDocument: (id: string) => binaryDocumentSource.read(id),
    commitDocument: commitWorkspaceDocument,
    executeTreeCommit: executeWorkingTreeCommit,
    refreshWorkingTree,
    readWorkingTree,
    requestCommitMessage: requestWorkspacePrompt,
    runCommit: workingTree.runCommit,
    registerRepository: workspaceSession.commands.registerRepository,
    persistWorkspace: () => { void persistWorkspace(); },
    refreshCommitHistory: () => setCommitHistoryRefreshKey(current => current + 1),
    clearRemoteInspection: () => {
      setRemoteInspection(null);
      setRemoteCheckError(null);
    },
    inspectRemoteRepository: () => inspectRemoteRepositoryRef.current?.() ?? Promise.resolve(),
    setNotes,
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    setStorageError,
    setWorkingTreeNotice,
    setWorkingTreeError,
  }), [
    workspace, activeRepositoryId, activeRepository, binaryDocumentRecords, binaryUiState, saveState,
    workingTreeCommitting, flushPendingNoteSaves, refreshWorkingTree, requestWorkspacePrompt,
    workingTree.runCommit, workspaceSession.commands.registerRepository, persistWorkspace,
    setNotes, setBinaryDocumentRecords, setBinaryUiState, setStorageError, setWorkingTreeNotice, setWorkingTreeError,
  ]);

  const applicationController = useApplicationController({
    commands: workspaceSession.commands,
    startup: startupDependencies,
    repository: repositoryControllerDependencies,
    logout: logoutControllerDependencies,
    remoteDocumentRefresh: remoteDocumentRefreshDependencies,
    remoteWorkspaceSync: remoteWorkspaceSyncDependencies,
    treeOperations: treeOperationsDependencies,
    binaryDocumentOperations: binaryDocumentOperationsDependencies,
    githubCommitWorkflows: githubCommitWorkflowsDependencies,
    onStartupPreferencesLoaded: handleStartupPreferencesLoaded,
    onStartupLoaded: handleStartupLoaded,
    onStartupError: handleStartupError,
    onStartupComplete: handleStartupComplete,
  });


  const refreshRemoteDocument = applicationController.remote.refreshDocument;
  inspectRemoteRepositoryRef.current = applicationController.remote.inspectRemoteRepository;
  refreshRemoteDocumentRef.current = refreshRemoteDocument;

  const discardActiveDocument = useCallback(async (documentId: string, documentType: 'note' | 'binary') => {
    const snapshot = workspace;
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
    const sequence = remoteOpen.beginOperation();
    await refreshRemoteDocumentRef.current?.(documentId, documentType, repository.id, tab.branch, sequence, 'remote');
  }, [binaryDocumentRecords, binaryUiState, requestWorkspaceConfirmation, saveState, workingTreeCommitting, workspace]);

  useEffect(() => {
    if (!workspace || saveState === 'loading' || !activeTab || activeTab.repositoryId === LOCAL_REPOSITORY_ID) return;
    const key = `${activeTab.id}:${activeTab.branch}`;
    if (startupRemoteTabRef.current === key) return;
    startupRemoteTabRef.current = key;
    const sequence = remoteOpen.beginOperation();
    void refreshRemoteDocument(
      workspaceTabDocumentId(activeTab),
      workspaceTabDocumentType(activeTab),
      activeTab.repositoryId,
      activeTab.branch,
      sequence,
    );
  }, [activeTab, refreshRemoteDocument, saveState, workspace]);

  const saveActiveDocumentToGitHub = applicationController.githubCommits.saveActiveDocumentToGitHub;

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

  const { createFolder, renameTreeNode, moveTreeNode, deleteTreeNode } = applicationController.tree;
  const { createOfficeDocument, importBinaryDocument, saveBinaryDocument, deleteActiveBinaryDocument } = applicationController.binaryDocuments;

  const openBinaryDocument = useCallback(async (id: string) => {
    remoteOpen.invalidate();
    if (!workspace) return;
    try {
      let document = binaryDocumentRecords[id];
      if (!document) {
        document = await binaryDocumentSource.read(id);
        setBinaryDocumentRecords(current => ({ ...current, [id]: document! }));
      }
      const snapshot = workspace;
      const repository = snapshot.repositories.find(item => item.id === document.repositoryId);
      const existing = snapshot.tabs.find(tab => workspaceTabDocumentType(tab) === 'binary' && workspaceTabDocumentId(tab) === id);
      const branch = existing?.branch ?? repository?.selectedBranch ?? repository?.defaultBranch ?? 'main';
      workspaceSession.commands.openTab(tabForBinary(document, branch));
      persistWorkspace();
      setBinaryUiState(current => ({ ...current, [id]: current[id] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 } }));
      setStorageError(null);
      const sequence = remoteOpen.beginOperation();
      startupRemoteTabRef.current = `binary:${id}:${branch}`;
      void refreshRemoteDocumentRef.current?.(id, 'binary', document.repositoryId, branch, sequence);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити документ.');
    }
  }, [binaryDocumentRecords, persistWorkspace, workspace, workspaceSession.commands]);

  const openFileNode = useCallback(async (node: WorkspaceFileNode) => {
    try {
      if (!node.documentId) {
        const repository = workspace?.repositories.find(item => item.id === node.repositoryId);
        if (!repository || node.repositoryId === LOCAL_REPOSITORY_ID) {
          throw new Error(`Локальний файл "${node.path}" не має документа.`);
        }
        await remoteOpen.openRemoteFile({
          node,
          repository,
          confirmLargeFile: requestWorkspaceConfirmation,
          getActiveRepositoryId: () => workspace?.activeRepositoryId ?? null,
          refreshFileNodes,
          onNoteMaterialized: note => setNotes(current => current.some(item => item.id === note.id)
            ? current.map(item => item.id === note.id ? note : item)
            : [...current, note]),
          openNote,
          openBinaryDocument,
        });
      } else {
        const note = notes.find(item => item.id === node.documentId);
        if (note) openNote(note);
        else await openBinaryDocument(node.documentId);
      }
      setStorageError(null);
      if (window.matchMedia('(max-width: 700px)').matches) setSidebarOpen(false);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : `Не вдалося відкрити "${node.path}".`);
    }
  }, [notes, openNote, openBinaryDocument, workspace, refreshFileNodes, requestWorkspaceConfirmation, remoteOpen.openRemoteFile]);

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
      const remoteNode: WorkspaceFileNode = {
        id: `remote:${repositoryId}:${path}`,
        repositoryId,
        path,
        parentPath: parentWorkspacePath(path),
        name: workspacePathName(path),
        kind: 'file',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await remoteOpen.openRemoteFile({
        node: remoteNode,
        repository: { ...repository, selectedBranch: branch },
        onProgress: (stage, detail) => { diagnostic[stage] = detail; },
        requireActiveRepository: false,
        confirmLargeFile: requestWorkspaceConfirmation,
        getActiveRepositoryId: () => workspace?.activeRepositoryId ?? null,
        refreshFileNodes,
        onNoteMaterialized: note => setNotes(current => current.some(item => item.id === note.id)
          ? current.map(item => item.id === note.id ? note : item)
          : [...current, note]),
        openNote,
        openBinaryDocument,
      });
    })().catch(error => {
      if (logoutInProgressRef.current) return;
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
  }, [activeNote, activeTab, fileNodes, openFileNode, openNote, openBinaryDocument, workspace, remoteOpen.openRemoteFile, refreshFileNodes, requestWorkspaceConfirmation]);

  const closeTab = useCallback(async (tabId: string) => {
    const snapshot = workspace;
    if (!snapshot) return;
    const tab = snapshot.tabs.find(item => item.id === tabId);
    if (tab && workspaceTabDocumentType(tab) === 'binary') {
      const documentId = workspaceTabDocumentId(tab);
      if (binaryUiState[documentId]?.dirty && !await requestWorkspaceConfirmation({ title: 'Відкинути незбережені зміни?', message: 'Документ має незбережені зміни. Якщо закрити вкладку, ці зміни буде втрачено.', confirmLabel: 'Закрити без збереження', danger: true })) return;
      setBinaryDocumentRecords(current => { const next = { ...current }; delete next[documentId]; return next; });
      setBinaryUiState(current => { const next = { ...current }; delete next[documentId]; return next; });
    }
    workspaceSession.commands.closeTab(tabId);
    persistWorkspace();
  }, [binaryUiState, persistWorkspace, requestWorkspaceConfirmation, workspace, workspaceSession.commands]);

  const deleteActiveNote = useCallback(async () => {
    if (!activeNote) return;
    const confirmed = await requestWorkspaceConfirmation({ title: 'Видалити нотатку?', message: `«${activeNote.title}» буде видалено з локального сховища.`, confirmLabel: 'Видалити', danger: true });
    if (!confirmed) return;
    try {
      documentSave.invalidatePendingSave();
      if (activeNote.path) await workspaceFileSystem.remove(activeNote.repositoryId, activeNote.path);
      else await documentSource.remove(activeNote.id);
      scrollPositionsRef.current.delete(activeNote.id);
      dirtyNoteIds.current.delete(activeNote.id);
      dirtyTitleNoteIds.current.delete(activeNote.id);
      workspaceSession.commands.closeTab(`note:${activeNote.id}`);
      const remaining = notes.filter(note => note.id !== activeNote.id);
      if (remaining.length === 0) {
        const replacement = makeNote('Без назви', '', 'Notes', LOCAL_REPOSITORY_ID);
        await workspaceFileSystem.createDocument(replacement, replacement.path!);
        setNotes([replacement]);
        workspaceSession.commands.openTab(tabForNote(replacement));
      } else {
        setNotes(remaining);
        if (!workspaceSession.commands.getSnapshot().activeTabId) workspaceSession.commands.openTab(tabForNote(remaining[0]));
      }
      persistWorkspace();
      await refreshFileNodes();
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити нотатку.');
    }
  }, [activeNote, notes, persistWorkspace, refreshFileNodes, requestWorkspaceConfirmation, workspaceSession.commands]);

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
    if (workspace?.activeRepositoryId === repositoryId) {
      await refreshFileNodes(repositoryId);
    }
    return remoteImage.content;
  }, [activeNote?.repositoryId, activeRepositoryId, activeTab, refreshFileNodes, workspace]);

  const handleEditorContentChange = useCallback((content: string) => {
    const noteId = activeNoteIdRef.current;
    if (!noteId) return;
    markContentDirty(noteId);
    setNotes(current => current.map(note => note.id === noteId
      ? { ...note, content, syncState: note.path ? (note.syncState === 'conflict' ? 'conflict' : 'dirty') : 'local', updatedAt: Date.now() }
      : note));
  }, []);

  const handleScrollPositionChange = useCallback((documentId: string, position: DocumentScrollPosition) => {
    if (!notes.some(note => note.id === documentId)) return;
    scrollPositionsRef.current.set(documentId, position);
  }, [notes]);

  const { selectLocalWorkspace, connectGitHubRepository } = applicationController.repository;
  const { logout } = applicationController;
  const { inspectRemoteRepository, refreshRemoteRepository, resolveRemoteConflict } = applicationController.remote;

  const createWorkingTreeCommit = applicationController.githubCommits.createWorkingTreeCommit;

  const isRemoteRepository = activeRepositoryId !== LOCAL_REPOSITORY_ID;


  const shellRegions = {
    header: (
      <AppHeader
        navigation={{ sidebarOpen, onToggleSidebar: toggleSidebar }}
        repository={{ name: activeRepository.name, isRemote: isRemoteRepository, isPrivate: activeRepository.isPrivate, pickerOpen: githubConnectionOpen, onOpenPicker: () => setGithubConnectionOpen(true) }}
        activity={{ busy: saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0 }}
        search={{ disabled: saveState === 'loading', onOpen: () => setSearchOpen(true) }}
        account={{
          menuRef: accountMenuRef,
          open: accountMenuOpen,
          onToggle: () => setAccountMenuOpen(value => !value),
          onHelp: () => setHelpOpen(true),
          onSettings: () => setSettingsOpen(true),
          onLogout: () => { setAccountMenuOpen(false); void logout(); },
          hasGitHubToken: Boolean(readGitHubAccessToken()),
          login: githubUser?.login ?? null,
          avatarUrl: githubUser?.avatar_url ?? null,
          logoutDisabled: logoutInProgress || saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0 || githubConnectionOpen || Object.values(binaryUiState).some(state => state.saveState === 'saving'),
          logoutLabel: logoutInProgress ? 'Вихід…' : 'Вийти з акаунта',
        }}
      />
    ),
    notice: (
      storageError ? <div className="storage-error" role="alert"><pre>{storageError}</pre><button type="button" className="storage-error-copy" aria-label="Копіювати діагностику" onClick={() => { if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(storageError); }}><Copy size={14} />Копіювати</button></div> : storageNotice ? <div className="storage-notice" role="status">{storageNotice}</div> : null
    ),
    sidebar: (
      <AppSidebar
        open={sidebarOpen}
        width={sidebarWidth}
        onToggle={toggleSidebar}
        onResizePointerDown={event => {
          sidebarResizeStartRef.current = { pointerX: event.clientX, width: sidebarWidth };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onResizePointerMove={event => {
          const start = sidebarResizeStartRef.current;
          if (!start || event.buttons !== 1) return;
          setSidebarWidth(Math.max(220, Math.min(420, start.width + event.clientX - start.pointerX)));
        }}
        onResizePointerUp={() => { sidebarResizeStartRef.current = null; }}
        onResizePointerCancel={() => { sidebarResizeStartRef.current = null; }}
        onResizeKeyDown={event => {
          if (event.key === 'ArrowLeft') setSidebarWidth(width => Math.max(220, width - 16));
          if (event.key === 'ArrowRight') setSidebarWidth(width => Math.min(420, width + 16));
        }}
        isRemoteRepository={isRemoteRepository}
        view={sidebarView}
        onViewChange={setSidebarView}
        branch={{
          owner: activeRepository.owner,
          repository: activeRepository.name,
          currentBranch: activeRepository.selectedBranch ?? activeRepository.defaultBranch,
          onSelectBranch: async branch => {
            const token = readGitHubAccessToken();
            if (!token) throw new Error('Авторизація GitHub відсутня.');
            const repository = await new GitHubClient(token, activeRepository.owner, activeRepository.name).getRepository();
            await connectGitHubRepository({ repository, branch }, false);
          },
          disabled: saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0,
        }}
        create={{
          onCreateNote: () => void createNote(),
          onCreateOffice: kind => void createOfficeDocument(kind),
          onCreateFolder: () => void createFolder(),
          onImportClick: () => fileInputRef.current?.click(),
          disabled: saveState === 'loading',
        }}
        fileInput={{
          inputRef: fileInputRef,
          accept: IMPORT_ACCEPT,
          onChange: event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void importBinaryDocument(file);
          },
        }}
        fileTree={{
          nodes: fileNodes,
          selectedPath: selectedFolderPath,
          activeDocumentId: activeTab ? workspaceTabDocumentId(activeTab) : null,
          onSelectFolder: setSelectedFolderPath,
          onOpenFile: openFileNode,
          onRename: node => void renameTreeNode(node),
          onMove: (node, target) => void moveTreeNode(node, target),
          onDelete: node => void deleteTreeNode(node),
          disabled: saveState === 'loading' || saveState === 'saving' || workingTreeCommitting,
          loadingPaths: remoteOpen.loadingPaths,
          changeStatusByPath: fileChangeStatusByPath,
        }}
        workingTree={{
          changes: workingTreeChanges,
          loading: workingTreeLoading,
          error: workingTreeError,
          notice: workingTreeNotice,
          committing: workingTreeCommitting,
          onCommit: () => void createWorkingTreeCommit(),
          remoteChanges: remoteInspection?.changes,
          remoteHeadChanged: remoteInspection?.hasNewCommits,
          remoteChecked: Boolean(remoteInspection),
          remoteChecking,
          remoteError: remoteCheckError,
          onCheckRemote: () => void inspectRemoteRepository(),
          onRefreshRemote: () => void refreshRemoteRepository(),
          onResolveRemoteChange: (change, resolution) => void resolveRemoteConflict(change, resolution),
          resolvingRemoteChangeId,
        }}
        history={{
          owner: activeRepository.owner,
          repository: activeRepository.name,
          branch: activeRepository.selectedBranch ?? activeRepository.defaultBranch,
          token: readGitHubAccessToken() ?? '',
          refreshKey: commitHistoryRefreshKey,
          onClose: () => setSidebarView('files'),
        }}
      />
    ),
    workspace: (
      <AppWorkspace
        workspace={{ snapshot: workspace, activeRepositoryId, activeTab, activeTabElementRef }}
        documents={{
          notes,
          binaryDocuments: binaryDocumentRecords,
          binaryUiState,
          binarySaveRequests,
          activeNote,
          activeBinaryDocument,
          activeBinaryUi,
          activeBinaryHandler,
          binaryHandlers,
        }}
        editor={{
          editorStates: editorStatesRef.current,
          scrollPosition: activeNote ? scrollPositionsRef.current.get(activeNote.id) : undefined,
          mode,
          lineWrapping: preferences.lineWrapping,
          lineNumbersEnabled: preferences.lineNumbers,
          fontSize: preferences.editorFontSize,
          outlineOpenByDefault: preferences.outlineOpenByDefault,
          minimapOpenByDefault: preferences.minimapOpenByDefault,
          backlinks: activeBacklinks,
          linkSuggestions: workspaceLinkSuggestions,
          searchNavigation: searchNavigation ?? undefined,
          onScrollPositionChange: handleScrollPositionChange,
          onModeChange: setMode,
          onOpenBacklink: openBacklink,
          onOpenWorkspaceLink: openWorkspaceLink,
          onContentChange: handleEditorContentChange,
          onAddImage: addImageToNote,
          resolveAttachment: resolveNoteAttachment,
          resolveWorkspaceImage,
        }}
        actions={{
          onSelectTab: tab => {
            const documentId = workspaceTabDocumentId(tab);
            workspaceSession.commands.selectTab(tab.id);
            persistWorkspace();
            if (workspaceTabDocumentType(tab) === 'note') {
              const selected = notes.find(item => item.id === documentId);
              if (selected) openNote(selected);
            } else {
              void openBinaryDocument(documentId);
            }
          },
          onCloseTab: closeTab,
          onSaveBinary: requestBinarySave,
          onDiscardBinary: documentId => void discardActiveDocument(documentId, 'binary'),
          onDeleteBinary: () => void deleteActiveBinaryDocument(),
          onDownloadBinary: (document, viewer) => {
            if (viewer === 'office' || viewer === 'html') {
              setBinaryUiState(current => {
                const state = current[document.id] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 };
                return { ...current, [document.id]: { ...state, downloadRequest: state.downloadRequest + 1 } };
              });
            } else {
              downloadDocument(document.content, document.title);
            }
          },
          onPrintBinary: documentId => setBinaryUiState(current => {
            const state = current[documentId] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 };
            return { ...current, [documentId]: { ...state, printRequest: state.printRequest + 1 } };
          }),
          onBinarySaveRequestHandled: documentId => setBinarySaveRequests(current => ({ ...current, [documentId]: 0 })),
          onSaveBinaryContent: async (documentId, content) => {
            try {
              await saveBinaryDocument(documentId, content);
            } catch (error) {
              pendingBinaryGitHubSaveRef.current.delete(documentId);
              throw error;
            }
            if (pendingBinaryGitHubSaveRef.current.delete(documentId)) {
              await saveActiveDocumentToGitHub(documentId, 'binary');
            }
          },
          onBinaryDirtyChange: (documentId, dirty) => setBinaryUiState(current => ({
            ...current,
            [documentId]: {
              ...(current[documentId] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 }),
              dirty,
            },
          })),
          onBinaryError: error => setStorageError(error.message),
          onSaveNote: () => {
            if (activeNote?.repositoryId === LOCAL_REPOSITORY_ID) void flushPendingNoteSaves();
            else if (activeNote) void saveActiveDocumentToGitHub(activeNote.id, 'note');
          },
          onDiscardNote: documentId => void discardActiveDocument(documentId, 'note'),
          onDeleteNote: () => void deleteActiveNote(),
          onDownloadNote: note => downloadDocument(new Blob([note.content], { type: 'text/markdown;charset=utf-8' }), `${note.title || 'Без назви'}.md`),
          onPrintNote: note => {
            void printMarkdownDocument(note.content, note.title || 'Без назви').catch(error => setStorageError(error instanceof Error ? error.message : 'Не вдалося надрукувати нотатку.'));
          },
          onUpdateNoteTitle: title => updateActiveNote({ title }),
          onOpenAttachments: setAttachmentsNoteId,
          onCreateNote: () => void createNote(),
        }}
        status={{
          workingTreeCommitting,
          saveState,
          activeRepositoryId,
          noteCanDiscard: Boolean(activeNote && (
            activeNote.syncState !== 'clean'
            || dirtyNoteIds.current.has(activeNote.id)
            || dirtyTitleNoteIds.current.has(activeNote.id)
          )),
        }}
        appearance={{ documentTheme: preferences.theme === 'system' ? 'auto' : preferences.theme === 'black' ? 'dark' : preferences.theme }}
      />
    ),
    overlays: (
      <AppOverlays
        repository={{
          open: githubConnectionOpen,
          onConnect: connectGitHubRepository,
          onSelectLocal: selectLocalWorkspace,
          onClose: () => setGithubConnectionOpen(false),
        }}
        workspaceAction={{ request: workspaceDialog, onResolve: resolveWorkspaceDialog }}
        linkRewriteProgress={linkRewriteProgress}
        help={{ open: helpOpen, onClose: () => setHelpOpen(false) }}
        settings={{ open: settingsOpen, preferences, onChange: updatePreferences, onClose: () => setSettingsOpen(false) }}
        attachments={{
          note: activeNote,
          open: Boolean(activeNote && attachmentsNoteId === activeNote.id),
          onClose: () => setAttachmentsNoteId(null),
        }}
        search={{
          open: searchOpen,
          repositoryId: activeRepositoryId,
          notes,
          onClose: () => setSearchOpen(false),
          onOpenResult: result => {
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
          },
        }}
      />
    ),
  };

  return (
    <AppShell
      appearance={{ density: preferences.density }}
      regions={shellRegions}
    />
  );

}
