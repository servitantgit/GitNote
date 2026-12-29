import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './AppShell';
import { AppHeader } from './AppHeader';
import { warmRemoteSearchIndex } from '../modules/search/search-service';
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
import {
  findIndexedWorkspaceMarkdownDependents,
  getWorkspaceMarkdownIndexVersion,
  rebuildWorkspaceMarkdownIndex,
  indexWorkspaceMarkdownNote,
  removeWorkspaceMarkdownIndexNote,
  replaceWorkspaceMarkdownIndexEntry,
} from '../infrastructure/storage/workspace-link-index-store';
import { DEFAULT_PREFERENCES, type AppPreferences } from '../modules/settings/preferences';
import type { WorkspaceActionDialogRequest, WorkspaceActionDialogResult, WorkspaceActionDialogProgressRequest, WorkspaceRenameDialogResult } from '../modules/workspace/WorkspaceActionDialog';
import type { GitHubRepositorySelection } from '../modules/github/GitHubConnectionDialog';
import { gitBlobSha } from '../core/domain/git-blob-sha';
import { documentVersionOf, StaleDocumentWriteError, type BinaryDocumentRecord, type DocumentRecord, type DocumentVersion } from '../core/domain/document-source';
import { githubRepositoryCanPush, projectLocalWorkspaceSnapshot, type WorkspaceSnapshot } from '../core/domain/workspace';
import type { ApplicationStartupResult } from './controllers/application-startup';
import { createRemoteRepositoryManifest } from '../core/domain/remote-manifest';
import { binaryDocumentSource, documentSource } from '../infrastructure/storage/local-document-source';
import { cacheRemoteMarkdownLinkRewrites, cacheRemoteWorkspaceFile, workspaceFileSystem } from '../infrastructure/storage/local-workspace-file-system';
import { resolveRemoteWorkspaceConflict } from '../infrastructure/storage/remote-workspace-conflicts';
import { resolveLocalWorkspaceImage } from '../infrastructure/storage/local-workspace-image-resolver';
import { downloadRemoteWorkspaceImage } from '../infrastructure/github/remote-workspace-image-resolver';
import { findWorkspaceNameCollision, isWorkspaceSystemFile, resolveWorkspaceLinkPath, validateWorkspaceName, workspacePathName, type WorkspaceFileNode } from '../core/domain/workspace-file-system';
import { composeWorkspaceCreateName, noteTitleFromPath, splitWorkspaceRenameName } from '../core/domain/workspace-rename';
import { readWorkingTree } from '../infrastructure/storage/local-working-tree';
import { discardWorkingTreeChange } from '../infrastructure/storage/discard-working-tree-change';
import { discardChangeConfirmation } from '../modules/workspace/publish-language';
import type { WorkingTreeChange } from '../core/domain/working-tree';
import type { RemoteRepositoryInspection } from '../core/domain/remote-repository';
import { getImportableDocumentExtensions, canImportDocument, resolveDocumentOpenTarget } from '../core/domain/document-opening';
import { isPlainTextFormatId } from '../core/domain/document-format';
import { noteAttachmentStore } from '../infrastructure/storage/local-note-attachment-store';
import { compressImage } from '../modules/attachments/image-compress';
import { downloadDocument } from '../modules/documents/document-download';
import { decodePlainTextBlob, decodePlainTextBytes } from '../modules/documents/plain-text-codec';
import { printMarkdownDocument } from '../modules/documents/markdown-print';
import { workspaceTabDocumentId, workspaceTabDocumentType } from '../core/domain/workspace';
import { DEMONSTRATION_NOTE_CONTENT, DEMONSTRATION_NOTE_PATH, DEMONSTRATION_NOTE_TITLE } from './welcome-note';
import { humanizeUserErrorMessage } from '../shared/user-error';
import {
  allowUnloadOnce,
  consumeAllowUnload,
  onServiceWorkerUpdateDeferred,
  onSessionFlushFailed,
  registerUnsavedWork,
  SESSION_ENDED_NOTICE_KEY,
} from '../shared/unsaved-work';

import { base64ToBytes, GitHubClient, type GitHubUser } from '../infrastructure/github/github-client';
import { commitWorkspaceDocument } from '../infrastructure/github/commit-working-tree';
import { executeWorkingTreeCommit } from './services/execute-working-tree-commit';
import { createGitHubRepositoryManifest, downloadGitHubRepositoryFile, readGitHubRepositoryManifest } from '../infrastructure/github/github-repository-loader';
import { persistRemoteManifestWorkspace, remoteManifestStore } from '../infrastructure/storage/remote-manifest-store';
import { createDefaultRemoteWorkspaceSyncDependencies } from './controllers/remote-workspace-sync-controller';
import { announceGitNotesLogout, clearGitHubAccessToken, GITHUB_REPOSITORY_PICKER_PENDING_KEY, readGitHubAccessToken } from '../infrastructure/github/github-session';
import { clearLocalWorkspaceChoice } from './entry-choice';
import { releaseActiveGitHubAccount } from '../infrastructure/github/github-active-account';
import { clearGitHubBrowserData, clearGitNotesBrowserData } from '../infrastructure/storage/logout-cleanup';
import { useRemoteOpen } from './hooks/useRemoteOpen';
import { useWorkingTree } from './hooks/useWorkingTree';
import { useWorkspaceSession } from './hooks/useWorkspaceSession';
import { useDocumentSave } from './hooks/useDocumentSave';
import { useApplicationController } from './hooks/useApplicationController';
import { scanRemoteMarkdownLinkRewrites, isRemoteMarkdownPath, type RemoteMarkdownLinkRewrite, type RemoteMarkdownLinkRewriteProgress } from './services/scan-remote-markdown-link-rewrites';
import { rewriteWorkspaceMarkdownLinks } from '../infrastructure/storage/markdown-workspace-links';
import { TemplateDialog } from '../modules/templates/TemplateDialog';
import { collectExternalDropFiles } from '../modules/workspace/external-drop';
import { isSaveShortcut, shouldRunSaveShortcut } from './save-shortcut';
import {
  findLocalAttachmentReferences,
  localAttachmentDownloadConfirmation,
} from '../core/domain/local-attachment-references';
import { extensionOfPath, saveCustomTemplate, type DocumentTemplate } from '../modules/templates/document-templates';
import { clearUndoEntries, pruneUndoEntries, pushUndoEntry, UNDO_WINDOW_MS, type UndoQueueEntry } from './undo-queue';
import './app.css';

const LOCAL_REPOSITORY_ID = 'local-workspace';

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
  return { id: `note:${note.id}`, repositoryId: note.repositoryId, branch, documentType: 'note' as const, documentId: note.id, noteId: note.id, title: noteTitleFromPath(note.path, note.title || 'Без назви'), openedAt: Date.now() };
}

export function App() {
  const [localOnly] = useState(() => !readGitHubAccessToken());
  const [sessionEnded, setSessionEnded] = useState(() => {
    try {
      const ended = window.sessionStorage.getItem(SESSION_ENDED_NOTICE_KEY) === 'true';
      if (ended) window.sessionStorage.removeItem(SESSION_ENDED_NOTICE_KEY);
      return ended;
    } catch { return false; }
  });
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [mode, setMode] = useState<EditorMode>(DEFAULT_PREFERENCES.defaultMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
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
  const [searchWarmup, setSearchWarmup] = useState<{ completed: number; total: number } | null>(null);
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
  const [discardingChangeId, setDiscardingChangeId] = useState<string | null>(null);
  const [remoteCheckError, setRemoteCheckErrorState] = useState<string | null>(null);
  const setRemoteCheckError = useCallback((message: string | null) => setRemoteCheckErrorState(humanizeUserErrorMessage(message)), []);
  const [selectedFolderPath, setSelectedFolderPath] = useState('');
  const [binaryDocumentRecords, setBinaryDocumentRecords] = useState<Record<string, BinaryDocumentRecord>>({});
  const [binaryUiState, setBinaryUiState] = useState<Record<string, { dirty: boolean; saveState: SaveState; printRequest: number; downloadRequest: number }>>({});
  const [binarySaveRequests, setBinarySaveRequests] = useState<Record<string, number>>({});
  const pendingBinaryGitHubSaveRef = useRef(new Set<string>());
  const binarySaveWaitersRef = useRef(new Map<string, Array<{ resolve: () => void; reject: (error: unknown) => void }>>());
  const [updateDeferred, setUpdateDeferred] = useState(false);
  const [sessionFlushFailed, setSessionFlushFailed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceSession = useWorkspaceSession(localOnly);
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
    captureCleanContent,
    getCleanContent,
    getDirtyGeneration,
    clearContentDirty,
    hasPending,
    clearDirty,
    scheduleAutosave,
    flushSave,
    getPersistedVersion,
    rememberPersistedVersion,
    forgetPersistedVersion,
    pausedNoteIds,
    pausedNoteIdsRef,
    pauseNoteSave,
    resumeNoteSave,
  } = documentSave;
  const relocationCountRef = useRef(0);
  const [relocationTick, setRelocationTick] = useState(0);
  const [staleConflicts, setStaleConflicts] = useState<Array<{
    documentId: string;
    kind: 'note' | 'binary';
    current: DocumentRecord | BinaryDocumentRecord | null;
    localTitle: string;
    localPath?: string;
    localContent?: Blob;
  }>>([]);
  const staleQueueRef = useRef<typeof staleConflicts>([]);
  const staleProcessingRef = useRef(false);
  const processStaleQueueRef = useRef<(() => Promise<void>) | null>(null);
  const workspaceDialogRef = useRef<WorkspaceActionDialogRequest | null>(null);
  workspaceDialogRef.current = workspaceDialog;
  const pendingForceBinarySaveRef = useRef(new Map<string, DocumentVersion>());
  const [storageError, setStorageErrorState] = useState<string | null>(null);
  const setStorageError = useCallback((message: string | null) => setStorageErrorState(humanizeUserErrorMessage(message)), []);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [undoEntries, setUndoEntries] = useState<UndoQueueEntry[]>([]);
  const [undoBusyIds, setUndoBusyIds] = useState<ReadonlySet<string>>(new Set());
  const showUndoNotice = useCallback((message: string, undo: () => Promise<void>, workspaceId = '', paths?: string[]) => {
    const now = Date.now();
    setUndoEntries(current => pushUndoEntry(current, {
      id: crypto.randomUUID(), message, workspaceId, paths, expiresAt: now + UNDO_WINDOW_MS, undo,
    }, now));
  }, []);
  const clearCommittedUndoEntries = useCallback((repositoryId: string, paths?: string[]) => {
    setUndoEntries(current => clearUndoEntries(current, repositoryId, paths));
  }, []);
  useEffect(() => {
    if (undoEntries.length === 0) return;
    const timer = window.setInterval(() => {
      setUndoEntries(current => {
        const next = pruneUndoEntries(current);
        return next.length === current.length ? current : next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [undoEntries.length]);
  const runUndoEntry = useCallback(async (entry: UndoQueueEntry) => {
    setUndoBusyIds(current => new Set(current).add(entry.id));
    try {
      await entry.undo();
      setUndoEntries(current => current.filter(item => item.id !== entry.id));
      setStorageError(null);
    } catch (error) {
      // Keep the entry: a conflict can be resolved and undo retried/dismissed.
      setStorageError(error instanceof Error ? error.message : 'Не вдалося скасувати дію.');
    } finally {
      setUndoBusyIds(current => {
        const next = new Set(current); next.delete(entry.id); return next;
      });
    }
  }, [setStorageError]);
  const logoutInProgressRef = useRef(false);
  const activeNoteIdRef = useRef<string | null>(null);
  const editorStatesRef = useRef(new Map<string, EditorState>());
  const scrollPositionsRef = useRef(new Map<string, DocumentScrollPosition>());
  const workspaceDialogResolverRef = useRef<((result: WorkspaceActionDialogResult) => void) | null>(null);
  const workspaceDialogSequenceRef = useRef(0);
  const refreshRemoteDocumentRef = useRef<((documentId: string, documentType: 'note' | 'binary', repositoryId: string, branch: string, sequence: number, preferredChoice?: 'local' | 'remote') => Promise<void>) | null>(null);
  const inspectRemoteRepositoryRef = useRef<(() => Promise<void>) | null>(null);
  const autoRefreshRemoteRepositoryRef = useRef<(() => Promise<void>) | null>(null);
  const autoRemoteCheckInFlightRef = useRef<Promise<void> | null>(null);
  const lastAutoRemoteCheckRef = useRef(0);
  const autoCheckRepositoryRef = useRef<string | null>(null);
  const repositoryPickerWasOpenRef = useRef(false);
  const wasOfflineRef = useRef(false);
  const remoteOpen = useRemoteOpen();
  const startupRemoteTabRef = useRef<string | null>(null);
  const notesRef = useRef<DocumentRecord[]>([]);

  const updatePreferences = useCallback((next: AppPreferences) => {
    const value = next.rememberSidebarState && !preferences.rememberSidebarState ? { ...next, sidebarOpen } : next;
    setPreferences(value);
    if (value.defaultMode !== preferences.defaultMode) setMode(value.defaultMode);
    void settingsStore.save(value).catch(error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти налаштування.'));
  }, [preferences, sidebarOpen]);

  const resetPreferences = useCallback(() => {
    const value = { ...DEFAULT_PREFERENCES };
    setPreferences(value);
    setMode(value.defaultMode);
    setSidebarOpen(true);
    setSidebarWidth(260);
    void settingsStore.save(value).catch(error => setStorageError(error instanceof Error ? error.message : 'Не вдалося скинути налаштування.'));
  }, []);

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
    const noteTitles = new Map(notes.map(note => [note.id, noteTitleFromPath(note.path, note.title.trim() || 'Без назви')]));
    return fileNodes.filter(node => node.kind === 'file' && !isWorkspaceSystemFile(node.name)).map(node => ({
      path: node.path,
      title: (node.documentId && noteTitles.get(node.documentId)) || node.name,
    }));
  }, [fileNodes, notes]);
  const activeBinaryDocument = activeTab && workspaceTabDocumentType(activeTab) === 'binary'
    ? binaryDocumentRecords[workspaceTabDocumentId(activeTab)] ?? null
    : null;
  const binaryHandlers = useMemo(() => Object.fromEntries(
    Object.values(binaryDocumentRecords).map(document => [document.id, resolveDocumentOpenTarget(document.path ? workspacePathName(document.path) : document.title, document.mediaType).handler]),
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
        && (dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id) || pausedNoteIdsRef.current.has(note.id)
          || (note.repositoryId !== LOCAL_REPOSITORY_ID && (note.syncState === 'dirty' || note.syncState === 'conflict')))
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
    // saveState is a dependency because dirty IDs are refs: autosave clears
    // them without changing notes, and the local modified marker must clear
    // at the same moment the header returns to «Збережено».
  }, [activeRepositoryId, binaryDocumentRecords, binaryUiState, notes, pausedNoteIds, saveState, workingTreeChanges]);
  activeNoteIdRef.current = activeNote?.id ?? null;
  notesRef.current = notes;

  const persistWorkspace = useCallback(() => workspaceSession.persistCurrentWorkspace({
    skip: logoutInProgressRef.current,
    onError: error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти стан робочого простору.'),
  }), [workspaceSession.persistCurrentWorkspace]);

  const repositoryMetadataAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeRepositoryId || activeRepository.id !== activeRepositoryId || activeRepository.id === LOCAL_REPOSITORY_ID) return;
    if (typeof activeRepository.isPrivate === 'boolean' && typeof activeRepository.canPush === 'boolean') return;
    // GitHub may omit permissions; ask once per repository per page load
    // instead of looping on an unknown that stays unknown.
    if (repositoryMetadataAttemptedRef.current.has(activeRepository.id)) return;
    const token = readGitHubAccessToken();
    if (!token) return;
    repositoryMetadataAttemptedRef.current.add(activeRepository.id);
    let cancelled = false;
    void new GitHubClient(token, activeRepository.owner, activeRepository.name).getRepository()
      .then(repository => {
        if (cancelled) return;
        const current = workspace?.repositories.find(item => item.id === activeRepository.id);
        if (current) {
          workspaceSession.commands.registerRepository({
            ...current,
            isPrivate: repository.private,
            canPush: githubRepositoryCanPush(repository) ?? current.canPush,
            archived: repository.archived,
          });
          persistWorkspace();
        }
      })
      .catch(() => { /* Keep visibility/access unknown when GitHub metadata is unavailable. */ });
    return () => { cancelled = true; };
  }, [activeRepository.id, activeRepository.isPrivate, activeRepository.canPush, activeRepository.name, activeRepository.owner, activeRepositoryId, persistWorkspace]);


  const refreshFileNodes = useCallback(async (repositoryId = activeRepositoryId) => {
    setFileNodes(await listWorkspaceTree(repositoryId));
  }, [activeRepositoryId]);

  useEffect(() => {
    remoteOpen.invalidate();
  }, [activeRepositoryId]);

  useEffect(() => {
    if (!activeRepositoryId || activeRepositoryId === LOCAL_REPOSITORY_ID) {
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

  // Background search-cache warmup: index unopened remote files right after
  // a GitHub workspace opens, so the first search is instant instead of
  // waiting for indexing. SHA cache makes repeat opens nearly free; a
  // repository switch or disabling the preference cancels the stale run via
  // isCurrent. Explicit search still indexes on demand when this is off.
  useEffect(() => {
    if (!preferences.backgroundSearchIndexing) {
      setSearchWarmup(null);
      return;
    }
    if (!activeRepositoryId || activeRepositoryId === LOCAL_REPOSITORY_ID || fileNodes.length === 0) return;
    let current = true;
    const repositoryId = activeRepositoryId;
    const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
    const timer = window.setTimeout(() => {
      void (async () => {
        const token = readGitHubAccessToken();
        if (!token || !current) return;
        const manifest = await remoteManifestStore.get(repositoryId, branch).catch(() => null);
        if (!manifest || !current) return;
        const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
        const materializedPaths = new Set([
          ...notes.filter(note => note.repositoryId === repositoryId).map(note => note.path).filter(Boolean) as string[],
          ...fileNodes.filter(node => node.documentId).map(node => node.path),
        ]);
        await warmRemoteSearchIndex(repositoryId, materializedPaths, {
          files: manifest.files,
          readTextBlob: async (sha: string, options?: { force?: boolean; background?: boolean }) =>
            decodePlainTextBytes(base64ToBytes((await client.getBlobBase64(sha, options)).contentBase64)).text,
        }, {
          isCurrent: () => current,
          onProgress: progress => {
            if (current && progress.total > 0 && progress.completed < progress.total) {
              setSearchWarmup({ completed: progress.completed, total: progress.total });
            }
          },
        }).catch(() => undefined);
        if (current) setSearchWarmup(null);
      })();
    }, 600);
    return () => { current = false; window.clearTimeout(timer); setSearchWarmup(null); };
    // notes/fileNodes intentionally not deps: warmup runs once per workspace
    // open; dedupe in warmRemoteSearchIndex guards repeats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRepositoryId, activeRepository.selectedBranch, fileNodes.length > 0, preferences.backgroundSearchIndexing]);

  const requestWorkspacePrompt = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'prompt' }>, 'id' | 'type'>) => new Promise<string | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(typeof result === 'string' ? result : null);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'prompt' });
  }), []);

  const requestWorkspaceCreate = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'create' }>, 'id' | 'type'>) => new Promise<string | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(typeof result === 'string' ? result : null);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'create' });
  }), []);

  const requestWorkspaceRename = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'rename' }>, 'id' | 'type'>) => new Promise<WorkspaceRenameDialogResult | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(
      result && typeof result === 'object' ? result : null,
    );
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'rename' });
  }), []);

  const requestWorkspaceConfirmation = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'confirm' }>, 'id' | 'type'>) => new Promise<boolean>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(result === true);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'confirm' });
  }), []);

  const requestWorkspaceVersionChoice = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'version-choice' }>, 'id' | 'type'>) => new Promise<'local' | 'remote' | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(result === 'local' || result === 'remote' ? result : null);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'version-choice' });
  }), []);

  const requestWorkspaceChoice = useCallback((options: Omit<Extract<WorkspaceActionDialogRequest, { type: 'choice' }>, 'id' | 'type'>) => new Promise<string | null>(resolve => {
    workspaceDialogResolverRef.current = result => resolve(typeof result === 'string' ? result : null);
    setWorkspaceDialog({ ...options, id: ++workspaceDialogSequenceRef.current, type: 'choice' });
  }), []);

  type StaleConflict = (typeof staleConflicts)[number];

  const removeStaleConflict = useCallback((documentId: string) => {
    setStaleConflicts(current => current.filter(item => item.documentId !== documentId));
  }, []);

  const enqueueStaleConflict = useCallback((conflict: StaleConflict) => {
    setStaleConflicts(current => [
      ...current.filter(item => item.documentId !== conflict.documentId),
      conflict,
    ]);
    if (!staleQueueRef.current.some(item => item.documentId === conflict.documentId)) {
      staleQueueRef.current.push(conflict);
    } else {
      staleQueueRef.current = staleQueueRef.current.map(item =>
        item.documentId === conflict.documentId ? conflict : item);
    }
    void processStaleQueueRef.current?.();
  }, []);

  const resolveStaleConflict = async (conflict: StaleConflict): Promise<void> => {
    const { documentId, kind } = conflict;
    // Re-read storage: the other window may have moved again since the
    // failed write, and the choice must be about the newest stored version.
    const current = kind === 'note'
      ? await database.notes.get(documentId).catch(() => undefined) ?? null
      : await binaryDocumentSource.read(documentId).catch(() => null);
    const localNote = kind === 'note' ? notesRef.current.find(note => note.id === documentId) : undefined;
    const localBinary = kind === 'binary' ? binaryDocumentRecords[documentId] : undefined;
    if (kind === 'note' && !localNote) { removeStaleConflict(documentId); resumeNoteSave(documentId); return; }
    const localTitle = localNote?.title ?? localBinary?.title ?? conflict.localTitle;
    const localPath = localNote?.path ?? localBinary?.path ?? conflict.localPath;
    const deleted = current === null;

    let diff: { beforeLabel: string; afterLabel: string; before: string; after: string } | undefined;
    if (!deleted && kind === 'note' && localNote) {
      diff = {
        beforeLabel: 'Версія з іншого вікна',
        afterLabel: 'Ваша версія в цьому вікні',
        before: (current as DocumentRecord).content,
        after: localNote.content,
      };
    } else if (!deleted && kind === 'binary' && conflict.localContent) {
      const target = resolveDocumentOpenTarget(localTitle, localBinary?.mediaType ?? conflict.localContent.type);
      if (isPlainTextFormatId(target.format.id) || target.format.id === 'html') {
        try {
          const [before, after] = await Promise.all([
            decodePlainTextBlob((current as BinaryDocumentRecord).content),
            decodePlainTextBlob(conflict.localContent),
          ]);
          diff = { beforeLabel: 'Версія з іншого вікна', afterLabel: 'Ваша версія в цьому вікні', before: before.text, after: after.text };
        } catch { diff = undefined; }
      }
    }
    const sizeNote = !deleted && kind === 'binary'
      ? ` Розмір у сховищі: ${(current as BinaryDocumentRecord).size} байт; вашої версії: ${conflict.localContent?.size ?? 0} байт.`
      : '';
    const choice = await requestWorkspaceVersionChoice({
      title: deleted ? 'Документ видалено в іншому вікні' : 'Документ змінено в іншому вікні',
      message: deleted
        ? `«${localPath ?? localTitle}» уже немає у сховищі. Ваша версія існує тільки в цьому вікні й ще не збережена.`
        : `«${localPath ?? localTitle}» змінено в іншому вікні, тому вашу версію ще не збережено: вона існує тільки в цьому вікні. Нічого не перезаписано.${sizeNote}`,
      details: deleted
        ? 'Завантажте свою версію, щоб не втратити її, або закрийте документ без збереження.'
        : '«Залишити мою версію» запише ваш текст поверх версії з іншого вікна. «Взяти версію з іншого вікна» відкине ваші незбережені зміни в цьому вікні.',
      localLabel: deleted ? 'Завантажити мою версію' : 'Залишити мою версію',
      remoteLabel: deleted ? 'Закрити без збереження' : 'Взяти версію з іншого вікна',
      cancelLabel: 'Вирішити пізніше',
      autofocus: 'cancel',
      diff,
    });
    if (choice === null) {
      // Paused: autosave stays off for this document and the banner remains.
      setStaleConflicts(items => items.map(item => item.documentId === documentId
        ? { ...item, current, localTitle, localPath }
        : item));
      return;
    }
    if (deleted) {
      if (choice === 'local') {
        if (kind === 'note' && localNote) {
          downloadDocument(new Blob([localNote.content], { type: 'text/markdown;charset=utf-8' }), `${localNote.title || 'Без назви'}.md`);
        } else if (conflict.localContent) {
          downloadDocument(conflict.localContent, localTitle);
        }
        setStorageNotice('Вашу версію завантажено. Документ досі відкритий тільки в цьому вікні.');
        return; // banner stays until the user closes it explicitly
      }
      if (kind === 'note') {
        dirtyNoteIds.current.delete(documentId);
        dirtyTitleNoteIds.current.delete(documentId);
        resumeNoteSave(documentId);
        forgetPersistedVersion(documentId);
        editorStatesRef.current.delete(documentId);
        scrollPositionsRef.current.delete(documentId);
        setNotes(items => items.filter(note => note.id !== documentId));
        workspaceSession.commands.closeTab(`note:${documentId}`);
      } else {
        setBinaryDocumentRecords(items => { const next = { ...items }; delete next[documentId]; return next; });
        setBinaryUiState(items => { const next = { ...items }; delete next[documentId]; return next; });
        workspaceSession.commands.closeTab(`binary:${documentId}`);
      }
      persistWorkspace();
      removeStaleConflict(documentId);
      await refreshFileNodes().catch(() => undefined);
      return;
    }
    const stored = current as DocumentRecord | BinaryDocumentRecord;
    if (choice === 'remote') {
      if (kind === 'note') {
        const record = stored as DocumentRecord;
        dirtyNoteIds.current.delete(documentId);
        dirtyTitleNoteIds.current.delete(documentId);
        resumeNoteSave(documentId);
        rememberPersistedVersion(documentId, documentVersionOf(record), true);
        editorStatesRef.current.delete(documentId);
        scrollPositionsRef.current.delete(documentId);
        setNotes(items => items.map(note => note.id === documentId ? record : note));
      } else {
        const record = stored as BinaryDocumentRecord;
        setBinaryDocumentRecords(items => ({ ...items, [documentId]: record }));
        setBinaryUiState(items => ({
          ...items,
          [documentId]: { ...(items[documentId] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 }), dirty: false, saveState: 'saved' },
        }));
      }
      removeStaleConflict(documentId);
      setStorageError(null);
      return;
    }
    // Keep mine: force-write against the newest stored version, preserving
    // its baseSha baseline.
    try {
      if (kind === 'note' && localNote) {
        const latest = notesRef.current.find(note => note.id === documentId) ?? localNote;
        const result = await documentSource.writeNote(documentId, {
          content: latest.content,
          title: latest.title,
        }, documentVersionOf(stored));
        rememberPersistedVersion(documentId, result.version, true);
        resumeNoteSave(documentId);
        clearDirty(documentId);
        setNotes(items => items.map(note => note.id === documentId
          ? { ...note, baseSha: stored.baseSha, baseMode: stored.baseMode, path: stored.path, syncState: stored.baseSha ? 'dirty' : 'local', updatedAt: result.version.updatedAt }
          : note));
        removeStaleConflict(documentId);
        setStorageError(null);
        setSaveState('saved');
      } else if (kind === 'binary') {
        if (localBinary) {
          // Ask the viewer for its newest bytes; onSaveBinaryContent consumes
          // the forced expected version.
          pendingForceBinarySaveRef.current.set(documentId, documentVersionOf(stored));
          setBinaryUiState(items => ({
            ...items,
            [documentId]: { ...(items[documentId] ?? { dirty: true, saveState: 'error' as SaveState, printRequest: 0, downloadRequest: 0 }), saveState: 'saving' },
          }));
          setBinarySaveRequests(items => ({ ...items, [documentId]: (items[documentId] ?? 0) + 1 }));
          removeStaleConflict(documentId);
        } else if (conflict.localContent) {
          await binaryDocumentSource.write(documentId, conflict.localContent, documentVersionOf(stored));
          removeStaleConflict(documentId);
        }
      }
    } catch (error) {
      if (error instanceof StaleDocumentWriteError) {
        enqueueStaleConflict({ ...conflict, current: error.current });
      } else {
        setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти вашу версію.');
      }
    }
  };

  processStaleQueueRef.current = async () => {
    if (staleProcessingRef.current) return;
    staleProcessingRef.current = true;
    try {
      while (staleQueueRef.current.length > 0) {
        // Never steal another dialog's resolver.
        while (workspaceDialogRef.current) {
          await new Promise(resolve => window.setTimeout(resolve, 250));
        }
        const conflict = staleQueueRef.current.shift()!;
        await resolveStaleConflict(conflict);
      }
    } finally {
      staleProcessingRef.current = false;
    }
  };

  const writeNoteWithCas = useCallback(async (note: DocumentRecord): Promise<void> => {
    const expected = getPersistedVersion(note.id) ?? documentVersionOf(note);
    // An autosave snapshot can be superseded while it waits: the user typed
    // back to the clean baseline and content dirtiness was already cleared.
    // Writing the intermediate snapshot would resurrect the phantom change
    // in storage, so write the current content as the clean baseline.
    const latest = notesRef.current.find(item => item.id === note.id);
    const returnedToBaseline = Boolean(latest && latest.content !== note.content
      && !dirtyNoteIds.current.has(note.id)
      && latest.syncState !== 'dirty' && latest.syncState !== 'conflict'
      && getCleanContent(note.id) === latest.content);
    try {
      const result = await documentSource.writeNote(note.id, {
        content: dirtyNoteIds.current.has(note.id) ? note.content : returnedToBaseline ? latest!.content : undefined,
        title: dirtyTitleNoteIds.current.has(note.id) ? note.title : undefined,
        cleanBaseline: returnedToBaseline || undefined,
      }, expected);
      rememberPersistedVersion(note.id, result.version, true);
    } catch (error) {
      if (error instanceof StaleDocumentWriteError) {
        pauseNoteSave(note.id);
        enqueueStaleConflict({
          documentId: note.id,
          kind: 'note',
          current: error.current,
          localTitle: note.title,
          localPath: note.path,
        });
      }
      throw error;
    }
  }, [dirtyNoteIds, dirtyTitleNoteIds, enqueueStaleConflict, getCleanContent, getPersistedVersion, pauseNoteSave, rememberPersistedVersion]);


  // Persist "content is back at the committed baseline" so a reload does not
  // resurrect the phantom modified state autosave may have stored for the
  // intermediate edit. Guarded by the dirty generation: typing again before
  // this lands makes the clean write obsolete and it must not clear anything.
  const persistReturnedToBaseline = useCallback(async (note: DocumentRecord, generation: number) => {
    const stillBaseline = () => {
      const latest = notesRef.current.find(item => item.id === note.id);
      return latest?.content === note.content
        && !dirtyNoteIds.current.has(note.id)
        && getDirtyGeneration(note.id) === generation;
    };
    try {
      // Let the render that cleared dirtiness land first: notesRef still
      // holds the intermediate edit in the same tick as the editor event.
      await new Promise(resolve => window.setTimeout(resolve, 0));
      let expected = getPersistedVersion(note.id) ?? documentVersionOf(note);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (!stillBaseline()) return;
        try {
          const result = await documentSource.writeNote(note.id, {
            content: note.content,
            cleanBaseline: true,
          }, expected);
          rememberPersistedVersion(note.id, result.version, true);
          if (stillBaseline()) setSaveState(current => current === 'loading' ? current : hasPending() ? 'pending' : 'saved');
          return;
        } catch (error) {
          if (!(error instanceof StaleDocumentWriteError) || !error.current || attempt === 2) throw error;
          // Autosave of the intermediate edit landed first; retry against
          // the stored version it produced, still writing the baseline.
          expected = documentVersionOf(error.current as DocumentRecord);
          rememberPersistedVersion(note.id, expected, true);
        }
      }
    } catch (error) {
      if (stillBaseline()) {
        setSaveState('error');
        setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти нотатку.');
      }
    }
  }, [dirtyNoteIds, getDirtyGeneration, getPersistedVersion, hasPending, rememberPersistedVersion, setSaveState, setStorageError]);

  // Heal phantom dirty notes stored before this fix (or by an intermediate
  // autosave): content whose Git blob SHA equals the committed baseline is
  // clean, whatever the stored syncState says. Conflict is never healed.
  const healPhantomDirtyNotes = useCallback((loaded: DocumentRecord[]) => {
    for (const note of loaded) {
      if (note.syncState !== 'dirty' || !note.baseSha) continue;
      void gitBlobSha(note.content).then(async sha => {
        if (sha !== note.baseSha) return;
        const latest = notesRef.current.find(item => item.id === note.id);
        if (!latest || latest.content !== note.content || latest.syncState !== 'dirty'
          || dirtyNoteIds.current.has(note.id)) return;
        captureCleanContent(note.id, note.content);
        setNotes(current => current.map(item => item.id === note.id && item.content === note.content
          ? { ...item, syncState: 'clean' as const }
          : item));
        await persistReturnedToBaseline({ ...note, syncState: 'clean' }, getDirtyGeneration(note.id));
      }).catch(() => undefined);
    }
  }, [captureCleanContent, dirtyNoteIds, getDirtyGeneration, persistReturnedToBaseline]);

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
    preferGitHubWorkspace: !localOnly,
    ensureWorkspaceFolders: async () => {
      await Promise.all(['Notes', 'Documents'].map(name => ensureWorkspaceFolder(LOCAL_REPOSITORY_ID, name)));
    },
    loadNotes: async () => {
      const documentMetas = (await documentSource.list())
        .filter(meta => !localOnly || meta.repositoryId === LOCAL_REPOSITORY_ID);
      return Promise.all(documentMetas.map(async meta => ({
        ...meta,
        ...await documentSource.read(meta.id),
      })));
    },
    loadWorkspace: async () => {
      const snapshot = await workspaceStore.get();
      return snapshot && localOnly
        ? projectLocalWorkspaceSnapshot(snapshot, LOCAL_REPOSITORY_ID)
        : snapshot;
    },
    loadBinaryMetadata: async () => (await binaryDocumentSource.list())
      .filter(document => !localOnly || document.repositoryId === LOCAL_REPOSITORY_ID),
    loadPreferences: () => settingsStore.get(),
    createWelcomeNote: () => ({ ...makeNote(DEMONSTRATION_NOTE_TITLE, DEMONSTRATION_NOTE_CONTENT), path: DEMONSTRATION_NOTE_PATH }),
    renameDemonstrationNoteFile: async (note: DocumentRecord) => {
      await workspaceFileSystem.rename(LOCAL_REPOSITORY_ID, note.path!, DEMONSTRATION_NOTE_PATH);
      // Relocation bumps updatedAt in storage; return the stored record so
      // the first edit does not false-stale against our own rename.
      const metadata = (await documentSource.list()).find(item => item.id === note.id);
      return metadata ? { ...metadata, ...await documentSource.read(note.id) } : { ...note, path: DEMONSTRATION_NOTE_PATH };
    },
    updateWelcomeNote: async (note: DocumentRecord, title: string, content: string) => {
      const updatedAt = Math.max(Date.now(), note.updatedAt + 1);
      const next = { ...note, title, content, updatedAt };
      await database.transaction(
        'rw', database.notes, database.workspaceLinkIndex,
        database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
        database.remoteManifests,
        async () => {
          const updated = await database.notes.update(note.id, { title, content, updatedAt });
          if (!updated) throw new Error('Не вдалося оновити демонстраційну нотатку.');
          await indexWorkspaceMarkdownNote(next);
        },
      );
      return next;
    },
    createDocument: async (note: DocumentRecord) => {
      await workspaceFileSystem.createDocument(note, note.path!);
      // Creation stamps the stored record; hand back what is actually
      // stored so the first edit expects the real version.
      const metadata = (await documentSource.list()).find(item => item.id === note.id);
      return metadata ? { ...metadata, ...await documentSource.read(note.id) } : note;
    },
    listWorkspaceTree,
    readBinaryDocument: (documentId: string) => binaryDocumentSource.read(documentId),
    persistWorkspace: () => workspaceSession.persistCurrentWorkspace({
      onError: error => setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти стан робочого простору.'),
    }),
  }), [localOnly, workspaceSession.persistCurrentWorkspace]);

  const handleStartupPreferencesLoaded = useCallback((loadedPreferences: AppPreferences) => {
    setPreferences(loadedPreferences);
    setMode(loadedPreferences.defaultMode);
    setSidebarOpen(loadedPreferences.rememberSidebarState ? loadedPreferences.sidebarOpen : true);
  }, []);
  const handleStartupLoaded = useCallback((result: ApplicationStartupResult) => {
    setNotes(result.notes);
    healPhantomDirtyNotes(result.notes);
    setFileNodes(result.fileNodes);
    setBinaryDocumentRecords(result.binaryDocumentRecords);
  }, [healPhantomDirtyNotes]);
  const handleStartupError = useCallback((error: unknown) => {
    setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити локальне сховище.');
    setSaveState('error');
  }, [setSaveState]);
  const handleStartupComplete = useCallback(() => setSaveState('saved'), [setSaveState]);



  useEffect(() => {
    if (githubPickerAutoOpenHandledRef.current || saveState !== 'saved' || !workspace) return;
    githubPickerAutoOpenHandledRef.current = true;
    try {
      // Fresh OAuth sets this marker, but GitHub-first startup no longer
      // depends on it: every signed-in load without a connected repository
      // lands in the picker/create flow, never in secondary local files.
      window.sessionStorage.removeItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY);
    } catch {
      // The OAuth session may remain usable even when session storage becomes unavailable.
    }
    if (!readGitHubAccessToken()) return;
    const hasConnectedRepository = workspace.repositories.some(repository => repository.id !== LOCAL_REPOSITORY_ID);
    if (!hasConnectedRepository) setGithubConnectionOpen(true);
  }, [saveState, workspace]);
  const autosaveReady = saveState !== 'loading';
  useEffect(() => {
    if (!autosaveReady) return;
    // While a rename/move bumps storage versions, writing would false-stale
    // against our own relocation; relocationTick reschedules afterwards.
    if (relocationCountRef.current > 0) return;
    const pendingNotes = notes.filter(note =>
      (dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id))
      && !pausedNoteIdsRef.current.has(note.id));
    if (pendingNotes.length === 0) return;

    return scheduleAutosave(
      pendingNotes,
      writeNoteWithCas,
      savedNote => {
        const currentNote = notes.find(note => note.id === savedNote.id);
        if (currentNote?.updatedAt === savedNote.updatedAt) clearDirty(savedNote.id);
        setStorageError(null);
      },
      error => {
        if (!(error instanceof StaleDocumentWriteError)) {
          setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти нотатку.');
        }
      },
    );
    // Deliberately depend on the boolean ready gate, not saveState itself:
    // scheduleAutosave changes saved -> pending -> saving, and depending on
    // those transitions reschedules/invalidates its own write under load,
    // leaving an autosaved note hanging as unsaved forever.
  }, [autosaveReady, clearDirty, dirtyNoteIds, dirtyTitleNoteIds, notes, pausedNoteIds, pausedNoteIdsRef, relocationTick, scheduleAutosave, writeNoteWithCas]);

  const createNote = useCallback(async () => {
    if (saveState === 'loading' || !activeRepositoryId) return;
    const fileName = await requestWorkspaceCreate({
      title: 'Створити нотатку',
      label: 'Назва нотатки',
      initialValue: '',
      placeholder: 'Наприклад, Рахунки за грудень',
      targetFolder: selectedFolderPath,
      extension: '.md',
      siblingNames: fileNodes.filter(node => node.parentPath === selectedFolderPath).map(node => node.name),
      confirmLabel: 'Створити',
    });
    if (fileName === null) return;
    try {
      const title = fileName.replace(/\.md$/i, '');
      const path = selectedFolderPath ? `${selectedFolderPath}/${fileName}` : fileName;
      const note = { ...makeNote(title, '', selectedFolderPath, activeRepositoryId), path };
      await workspaceFileSystem.createDocument(note, path);
      const stored = await database.notes.get(note.id).catch(() => undefined) ?? note;
      rememberPersistedVersion(stored.id, documentVersionOf(stored), true);
      setNotes(current => [stored, ...current]);
      await refreshFileNodes();
      openNote(stored);
      setMode('source');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося створити нотатку.');
    }
  }, [activeRepositoryId, fileNodes, openNote, refreshFileNodes, rememberPersistedVersion, requestWorkspaceCreate, saveState, selectedFolderPath]);

  const createFromTemplate = useCallback(async (template: DocumentTemplate, fileName: string) => {
    if (!activeRepositoryId) throw new Error('Спочатку оберіть репозиторій GitHub або свідомо відкрийте локальний простір.');
    const title = fileName.slice(0, fileName.length - template.extension.length);
    const path = selectedFolderPath ? `${selectedFolderPath}/${fileName}` : fileName;
    const note = { ...makeNote(title, template.content, selectedFolderPath, activeRepositoryId), path };
    await workspaceFileSystem.createDocument(note, path);
    const stored = await database.notes.get(note.id).catch(() => undefined) ?? note;
    rememberPersistedVersion(stored.id, documentVersionOf(stored), true);
    setNotes(current => [stored, ...current]);
    await refreshFileNodes();
    openNote(stored);
    setMode('source');
  }, [activeRepositoryId, openNote, refreshFileNodes, rememberPersistedVersion, selectedFolderPath]);

  const saveActiveAsTemplate = useCallback(async () => {
    if (!activeNote) return;
    const entered = await requestWorkspacePrompt({
      title: 'Зберегти як шаблон',
      label: 'Назва шаблону',
      initialValue: noteTitleFromPath(activeNote.path, activeNote.title || 'Мій шаблон'),
      details: 'Шаблон збережеться лише в цьому браузері на цьому пристрої й не потрапить до GitHub-репозиторію.',
      confirmLabel: 'Зберегти шаблон',
    });
    if (entered === null) return;
    try {
      const name = validateWorkspaceName(entered);
      await saveCustomTemplate({
        id: `custom-${crypto.randomUUID()}`,
        name,
        description: 'Власний шаблон із цього браузера',
        extension: extensionOfPath(activeNote.path),
        content: activeNote.content,
        custom: true,
        createdAt: Date.now(),
      });
      setStorageNotice(`Шаблон «${name}» збережено в цьому браузері.`);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти шаблон.');
    }
  }, [activeNote, requestWorkspacePrompt]);

  const flushPendingNoteSaves = useCallback(async () => {
    const dirty = notesRef.current.filter(note => dirtyNoteIds.current.has(note.id) || dirtyTitleNoteIds.current.has(note.id));
    const pending = dirty.filter(note => !pausedNoteIdsRef.current.has(note.id));
    await flushSave(pending, writeNoteWithCas, note => clearDirty(note.id));
    if (dirty.some(note => pausedNoteIdsRef.current.has(note.id))) {
      throw new Error('Є документ, змінений в іншому вікні. Спочатку виберіть, яку версію залишити.');
    }
  }, [clearDirty, dirtyNoteIds, dirtyTitleNoteIds, flushSave, pausedNoteIdsRef, writeNoteWithCas]);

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
      unsavedNoteIds: [...new Set([
        ...dirtyNoteIds.current,
        ...dirtyTitleNoteIds.current,
        ...pausedNoteIdsRef.current,
      ])],
    }),
    listBinaryDocuments: () => binaryDocumentSource.list(),
    readWorkingTree: (repositoryId: string, currentNotes: DocumentRecord[]) => readWorkingTree(repositoryId, currentNotes),
    countAttachments: async (mode: 'github' | 'all') => {
      if (mode === 'all') return database.noteAttachments.count();
      const githubNoteIds = new Set((await database.notes.where('repositoryId').notEqual(LOCAL_REPOSITORY_ID).toArray()).map(note => note.id));
      if (!githubNoteIds.size) return 0;
      return database.noteAttachments.where('noteId').anyOf([...githubNoteIds]).count();
    },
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
    clearBrowserData: (mode: 'github' | 'all') => mode === 'github' ? clearGitHubBrowserData(LOCAL_REPOSITORY_ID) : clearGitNotesBrowserData(),
    clearAccessToken: () => {
      clearGitHubAccessToken();
      releaseActiveGitHubAccount();
    },
    closeDatabase: () => database.close(),
    redirectAfterLogout: (mode: 'github' | 'all') => { clearLocalWorkspaceChoice(); allowUnloadOnce(); window.location.replace(mode === 'github' ? '/app' : '/'); },
  }), [
    saveState, binaryUiState, workingTreeCommitting, remoteChecking, remoteOpen.loadingPaths,
    githubConnectionOpen, workspace, notes, dirtyNoteIds, dirtyTitleNoteIds, pausedNoteIdsRef,
    requestWorkspaceConfirmation, documentSave.invalidatePendingSave, remoteOpen.invalidate,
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
      workingTreeCommitting,
      logoutInProgress: logoutInProgressRef.current,
    }),
    getAccessToken: readGitHubAccessToken,
    readNotes: async (paths?: string[]) => {
      const metadata = paths
        ? (await Promise.all([...new Set(paths)].map(path =>
            database.notes.where('[repositoryId+path]').equals([activeRepositoryId, path]).first(),
          ))).filter((note): note is NonNullable<typeof note> => Boolean(note))
        : await documentSource.list();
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
    remoteInspection, remoteChecking, saveState, workingTreeCommitting, flushPendingNoteSaves, workspaceSession.commands,
    persistWorkspace, refreshFileNodes, requestWorkspaceConfirmation,
  ]);

  const treeOperationsDependencies = useMemo(() => ({
    localRepositoryId: LOCAL_REPOSITORY_ID,
    getContext: () => ({
      activeRepositoryId,
      fileNodes,
      // Header rename is not modal: context must see edits typed while the
      // relocation is in flight, not the render that started it.
      notes: notesRef.current,
      binaryDocuments: binaryDocumentRecords,
      binaryUiState,
      dirtyNoteIds: dirtyNoteIds.current,
      dirtyTitleNoteIds: dirtyTitleNoteIds.current,
      saveState,
      workspace,
      attachmentsNoteId,
      selectedFolderPath,
    }),
    requestCreate: requestWorkspaceCreate,
    requestRename: requestWorkspaceRename,
    requestConfirmation: requestWorkspaceConfirmation,
    flushPendingNoteSaves,
    invalidatePendingSave: documentSave.invalidatePendingSave,
    createFolder: (repositoryId: string, parentPath: string, name: string, options?: { preserveEmpty?: boolean }) => workspaceFileSystem.createFolder(repositoryId, parentPath, name, options),
    rename: (repositoryId: string, path: string, name: string) => workspaceFileSystem.rename(repositoryId, path, name),
    move: (repositoryId: string, path: string, targetParentPath: string) => workspaceFileSystem.move(repositoryId, path, targetParentPath),
    remove: (repositoryId: string, path: string) => workspaceFileSystem.remove(repositoryId, path),
    captureDeletionSnapshot: (repositoryId: string, path: string) => workspaceFileSystem.captureDeletionSnapshot(repositoryId, path),
    restoreDeletionSnapshot: (snapshot: unknown) => workspaceFileSystem.restoreDeletionSnapshot(snapshot as Parameters<typeof workspaceFileSystem.restoreDeletionSnapshot>[0]),
    restoreDeletionSnapshots: (snapshots: unknown[]) => workspaceFileSystem.restoreDeletionSnapshots(snapshots as Parameters<typeof workspaceFileSystem.restoreDeletionSnapshots>[0]),
    showUndoNotice,
    prepareRemoteMarkdownLinkRewrite: async (repositoryId: string, requestedPathChanges: ReadonlyMap<string, string>) => {
      if (repositoryId === LOCAL_REPOSITORY_ID) return null;
      if (!activeRepository || activeRepository.id !== repositoryId) throw new Error('Активний GitHub-репозиторій змінився. Повторіть переміщення.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const manifest = await remoteManifestStore.get(repositoryId, branch);
      if (!manifest) throw new Error('Manifest гілки відсутній. Оновіть дерево GitHub перед переміщенням.');
      const baselines = await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray();
      const materializedPaths = new Set(baselines.map(file => file.path));
      const token = readGitHubAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
      const readTextBlob = async (sha: string) =>
        new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes((await client.getBlobBase64(sha)).contentBase64));

      const indexVersion = await getWorkspaceMarkdownIndexVersion(repositoryId, branch);
      const indexBuildRequired = indexVersion?.status !== 'ready' || indexVersion.manifestVersion !== manifest.headSha;
      let candidateCount = 0;
      if (indexBuildRequired) {
        candidateCount = manifest.files.filter(file =>
          file.kind === 'note' && isRemoteMarkdownPath(file.path) && !materializedPaths.has(file.path),
        ).length;
      } else {
        const pathOperations = await database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray();
        const sourceByCurrentPath = new Map(pathOperations.flatMap(operation =>
          operation.currentPath ? [[operation.currentPath, operation.sourcePath] as const] : [],
        ));
        const movedMarkdownPaths = new Set([...requestedPathChanges.keys()].filter(isRemoteMarkdownPath));
        const indexedCandidates = await findIndexedWorkspaceMarkdownDependents(
          repositoryId, branch, requestedPathChanges, movedMarkdownPaths,
        );
        const candidateSourcePaths = new Set(indexedCandidates.map(path => sourceByCurrentPath.get(path) ?? path));
        candidateCount = manifest.files.filter(file =>
          file.kind === 'note' && isRemoteMarkdownPath(file.path)
            && !materializedPaths.has(file.path) && candidateSourcePaths.has(file.path),
        ).length;
      }

      const pendingIndexUpdates: Array<{
        sourcePath: string; currentPath: string; sha: string; content: string;
      }> = [];
      const plan = {
        candidateCount,
        indexBuildRequired,
        scan: async (pathChanges: ReadonlyMap<string, string>, onProgress: (progress: RemoteMarkdownLinkRewriteProgress) => void) => {
          const preloadedContentBySha = new Map<string, string>();
          const currentIndexVersion = await getWorkspaceMarkdownIndexVersion(repositoryId, branch);
          if (currentIndexVersion?.status !== 'ready' || currentIndexVersion.manifestVersion !== manifest.headSha) {
            // The first backfill happens only after the user confirms the move.
            const [cachedNotes, pathOperations, workspaceNodes] = await Promise.all([
              database.notes.where('repositoryId').equals(repositoryId).toArray(),
              database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
              database.fileNodes.where('repositoryId').equals(repositoryId).toArray(),
            ]);
            const existingPathChanges = new Map(pathOperations.flatMap(operation =>
              operation.currentPath ? [[operation.sourcePath, operation.currentPath] as const] : [],
            ));
            const existingPaths = new Set([
              ...manifest.files.map(file => file.path),
              ...workspaceNodes.map(node => node.path),
            ]);
            const remoteMarkdownFiles = manifest.files.filter(file =>
              file.kind === 'note' && isRemoteMarkdownPath(file.path) && !materializedPaths.has(file.path),
            );
            const remoteInputs: Array<{ path: string; content: string; sourceVersion: string }> =
              new Array(remoteMarkdownFiles.length);
            let nextRemoteIndex = 0;
            await Promise.all(Array.from({ length: Math.min(4, remoteMarkdownFiles.length) }, async () => {
              while (true) {
                const index = nextRemoteIndex++;
                if (index >= remoteMarkdownFiles.length) return;
                const file = remoteMarkdownFiles[index];
                const content = await readTextBlob(file.sha);
                preloadedContentBySha.set(file.sha, content);
                const currentPath = existingPathChanges.get(file.path) ?? file.path;
                remoteInputs[index] = {
                  path: currentPath,
                  content: rewriteWorkspaceMarkdownLinks(
                    content, file.path, currentPath, existingPathChanges, existingPaths,
                  ),
                  sourceVersion: file.sha,
                };
              }
            }));
            const cachedInputs = cachedNotes.flatMap(note => note.path && isRemoteMarkdownPath(note.path)
              ? [{ path: note.path, content: note.content, sourceVersion: `${note.updatedAt}:${note.baseSha ?? ''}` }]
              : []);
            await rebuildWorkspaceMarkdownIndex(
              repositoryId, branch, [...cachedInputs, ...remoteInputs], manifest.headSha,
            );
          }

          const pathOperations = await database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray();
          const sourceByCurrentPath = new Map(pathOperations.flatMap(operation =>
            operation.currentPath ? [[operation.currentPath, operation.sourcePath] as const] : [],
          ));
          const combinedPathChanges = new Map(pathOperations.flatMap(operation =>
            operation.currentPath ? [[operation.sourcePath, operation.currentPath] as const] : [],
          ));
          for (const [currentPath, nextPath] of pathChanges) {
            combinedPathChanges.set(sourceByCurrentPath.get(currentPath) ?? currentPath, nextPath);
          }
          const movedMarkdownPaths = new Set([...pathChanges.keys()].filter(isRemoteMarkdownPath));
          const candidates = await findIndexedWorkspaceMarkdownDependents(
            repositoryId, branch, pathChanges, movedMarkdownPaths,
          );
          const candidateSourcePaths = new Set(candidates.map(path => sourceByCurrentPath.get(path) ?? path));
          const actualCandidateCount = manifest.files.filter(file =>
            file.kind === 'note' && isRemoteMarkdownPath(file.path)
              && !materializedPaths.has(file.path) && candidateSourcePaths.has(file.path),
          ).length;
          plan.candidateCount = actualCandidateCount;
          return scanRemoteMarkdownLinkRewrites(
            manifest.files,
            materializedPaths,
            combinedPathChanges,
            { readTextBlob: async sha => preloadedContentBySha.get(sha) ?? readTextBlob(sha) },
            onProgress,
            candidateSourcePaths,
            document => { pendingIndexUpdates.push(document); },
          );
        },
        apply: async (rewrites: RemoteMarkdownLinkRewrite[]) => {
          await cacheRemoteMarkdownLinkRewrites(repositoryId, rewrites, manifest.files);
          const rewrittenSources = new Set(rewrites.map(rewrite => rewrite.sourcePath));
          for (const document of pendingIndexUpdates) {
            if (rewrittenSources.has(document.sourcePath)) continue;
            if (document.sourcePath !== document.currentPath) {
              await removeWorkspaceMarkdownIndexNote(repositoryId, document.sourcePath);
            }
            await replaceWorkspaceMarkdownIndexEntry(repositoryId, branch, {
              path: document.currentPath,
              content: document.content,
              sourceVersion: document.sha,
            });
          }
        },
      };
      return plan;
    },
    setLinkRewriteProgress,
    setStorageNotice,
    readNotes: async () => {
      const metadata = await documentSource.list();
      return Promise.all(metadata.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
    },
    readBinaryDocument: (id: string) => binaryDocumentSource.read(id),
    onRelocationChange: (active: boolean) => {
      relocationCountRef.current = Math.max(0, relocationCountRef.current + (active ? 1 : -1));
      if (relocationCountRef.current === 0) setRelocationTick(tick => tick + 1);
    },
    onNotesRefreshed: (refreshed: DocumentRecord[]) => {
      for (const note of refreshed) rememberPersistedVersion(note.id, documentVersionOf(note), true);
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
    requestWorkspaceCreate, requestWorkspaceRename, requestWorkspaceConfirmation, flushPendingNoteSaves,
    documentSave.invalidatePendingSave, workspaceSession.commands, persistWorkspace, refreshFileNodes,
    setLinkRewriteProgress, setStorageNotice, rememberPersistedVersion,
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
    requestCreate: requestWorkspaceCreate,
    validateName: validateWorkspaceName,
    canImport: canImportDocument,
    listFolder: (repositoryId: string, path: string) => workspaceFileSystem.list(repositoryId, path),
    createBinaryDocument: (document: BinaryDocumentRecord, path: string) => workspaceFileSystem.createBinaryDocument(document, path),
    createNoteDocument: async (note: DocumentRecord, path: string) => {
      await workspaceFileSystem.createDocument(note, path);
      return await database.notes.get(note.id).catch(() => undefined) ?? note;
    },
    onNoteImported: (note: DocumentRecord, replacedBinaryId?: string) => {
      setNotes(current => [note, ...current.filter(item => item.id !== note.id)]);
      rememberPersistedVersion(note.id, documentVersionOf(note), true);
      clearDirty(note.id);
      if (replacedBinaryId) {
        setBinaryDocumentRecords(current => {
          const next = { ...current };
          delete next[replacedBinaryId];
          return next;
        });
        setBinaryUiState(current => {
          const next = { ...current };
          delete next[replacedBinaryId];
          return next;
        });
        const snapshot = workspaceSession.commands.getSnapshot();
        const oldTab = snapshot.tabs.find(tab => tab.id === `binary:${replacedBinaryId}`);
        if (oldTab) {
          const previousActiveTabId = snapshot.activeTabId;
          workspaceSession.commands.closeTab(oldTab.id);
          workspaceSession.commands.openTab(tabForNote(note, oldTab.branch));
          if (previousActiveTabId && previousActiveTabId !== oldTab.id) {
            workspaceSession.commands.selectTab(previousActiveTabId);
          }
        }
      }
    },
    flushPendingNoteSaves,
    listWorkspaceNodes: async (repositoryId: string) => {
      const [nodes, noteMetas, binaryMetas] = await Promise.all([
        listWorkspaceTree(repositoryId),
        database.notes.where('repositoryId').equals(repositoryId).toArray(),
        database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const noteById = new Map(noteMetas.map(note => [note.id, note]));
      const binaryById = new Map(binaryMetas.map(document => [document.id, document]));
      return nodes.map(node => {
        const document = node.documentId
          ? noteById.get(node.documentId) ?? binaryById.get(node.documentId)
          : undefined;
        return {
          ...node,
          documentKind: node.documentId
            ? noteById.has(node.documentId) ? 'note' as const : 'binary' as const
            : 'remote' as const,
          documentUpdatedAt: document?.updatedAt,
          documentVersion: document ? documentVersionOf(document) : undefined,
          documentSyncState: document?.syncState,
          documentDirty: Boolean(node.documentId && binaryUiState[node.documentId]?.dirty),
        };
      });
    },
    replaceWorkspaceFile: (repositoryId: string, path: string, content: Blob, mediaType: string, expectedUpdatedAt?: number) =>
      workspaceFileSystem.replaceWorkspaceFile(repositoryId, path, content, mediaType, expectedUpdatedAt),
    replaceWorkspaceNote: (repositoryId: string, path: string, content: string, expectedVersion?: DocumentVersion) =>
      workspaceFileSystem.replaceWorkspaceNote(repositoryId, path, content, expectedVersion),
    createFolder: (repositoryId: string, parentPath: string, name: string) => workspaceFileSystem.createFolder(repositoryId, parentPath, name),
    setStorageNotice,
    readBinaryDocument: (id: string) => binaryDocumentSource.read(id),
    writeBinaryDocument: (id: string, content: Blob, expected: DocumentVersion) => binaryDocumentSource.write(id, content, expected),
    removeWorkspaceFile: (repositoryId: string, path: string) => workspaceFileSystem.remove(repositoryId, path),
    removeBinaryDocument: (id: string) => binaryDocumentSource.remove(id),
    refreshFileNodes,
    requestConfirmation: requestWorkspaceConfirmation,
    requestChoice: requestWorkspaceChoice,
    openTab: workspaceSession.commands.openTab,
    closeTab: workspaceSession.commands.closeTab,
    persistWorkspace: () => { void persistWorkspace(); },
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    setStorageError,
  }), [
    saveState, activeRepositoryId, activeRepository, selectedFolderPath, binaryDocumentRecords,
    binaryUiState, activeBinaryDocument, workingTreeCommitting, refreshFileNodes,
    requestWorkspaceConfirmation, requestWorkspaceChoice, workspaceSession.commands,
    persistWorkspace, rememberPersistedVersion, clearDirty, flushPendingNoteSaves,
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
    listBinaryDocuments: () => binaryDocumentSource.list(),
    commitDocument: commitWorkspaceDocument,
    executeTreeCommit: executeWorkingTreeCommit,
    refreshWorkingTree,
    readWorkingTree,
    requestCommitMessage: requestWorkspacePrompt,
    listAttachmentsByIds: (ids: string[]) => noteAttachmentStore.listByIds(ids),
    requestConfirmation: requestWorkspaceConfirmation,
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
    clearUndoEntries: clearCommittedUndoEntries,
  }), [
    workspace, activeRepositoryId, activeRepository, binaryDocumentRecords, binaryUiState, saveState,
    workingTreeCommitting, flushPendingNoteSaves, refreshWorkingTree, requestWorkspacePrompt,
    requestWorkspaceConfirmation, workingTree.runCommit, workspaceSession.commands.registerRepository, persistWorkspace,
    setNotes, setBinaryDocumentRecords, setBinaryUiState, setStorageError, setWorkingTreeNotice, setWorkingTreeError,
    clearCommittedUndoEntries,
  ]);

  const documentOpenWorkflowDependencies = useMemo(() => ({
    localRepositoryId: LOCAL_REPOSITORY_ID,
    getWorkspace: () => workspace,
    getNotes: () => notesRef.current,
    getFileNodes: () => fileNodes,
    getActiveNote: () => activeNote,
    getActiveTab: () => activeTab,
    getBinaryDocuments: () => binaryDocumentRecords,
    readBinaryDocument: (id: string) => binaryDocumentSource.read(id),
    setBinaryDocuments: setBinaryDocumentRecords,
    setBinaryUiState,
    openTab: workspaceSession.commands.openTab,
    persistWorkspace,
    remoteOpen,
    refreshRemoteDocument: (documentId: string, documentType: 'note' | 'binary', repositoryId: string, branch: string, sequence: number) =>
      refreshRemoteDocumentRef.current?.(documentId, documentType, repositoryId, branch, sequence) ?? Promise.resolve(),
    setStartupRemoteTab: (key: string) => { startupRemoteTabRef.current = key; },
    requestConfirmation: requestWorkspaceConfirmation,
    refreshFileNodes,
    setNotes,
    openNote,
    onFileOpened: () => {
      if (window.matchMedia('(max-width: 700px)').matches) setSidebarOpen(false);
    },
    setStorageError,
    listWorkspaceTree,
    resolveLinkPath: resolveWorkspaceLinkPath,
    getOrigin: () => window.location.origin,
    getAccessToken: readGitHubAccessToken,
    createGitHubClient: (token: string, owner: string, repository: string) => new GitHubClient(token, owner, repository),
    createManifest: createGitHubRepositoryManifest,
    getManifest: (repositoryId: string, branch: string) => remoteManifestStore.get(repositoryId, branch),
    persistManifestWorkspace: persistRemoteManifestWorkspace,
    isLogoutInProgress: () => logoutInProgressRef.current,
  }), [
    workspace, fileNodes, activeNote, activeTab, binaryDocumentRecords, remoteOpen,
    workspaceSession.commands, persistWorkspace, requestWorkspaceConfirmation,
    refreshFileNodes, openNote, setNotes, setBinaryDocumentRecords, setBinaryUiState,
  ]);

  const noteDocumentOperationsDependencies = useMemo(() => ({
    getActiveNote: () => activeNote,
    getNotes: () => notes,
    requestConfirmation: requestWorkspaceConfirmation,
    invalidatePendingSave: documentSave.invalidatePendingSave,
    removeWorkspaceFile: (repositoryId: string, path: string) => workspaceFileSystem.remove(repositoryId, path),
    removeDocument: (documentId: string) => documentSource.remove(documentId),
    deleteScrollPosition: (documentId: string) => { scrollPositionsRef.current.delete(documentId); },
    dirtyNoteIds: dirtyNoteIds.current,
    dirtyTitleNoteIds: dirtyTitleNoteIds.current,
    closeTab: workspaceSession.commands.closeTab,
    makeReplacementNote: () => {
      const taken = new Set(notes.map(note => note.path));
      let name = 'Без назви';
      for (let suffix = 2; taken.has(`Notes/${name}.md`); suffix += 1) name = `Без назви ${suffix}`;
      return { ...makeNote(name, '', 'Notes', LOCAL_REPOSITORY_ID), path: `Notes/${name}.md` };
    },
    createWorkspaceDocument: async (note: DocumentRecord, path: string) => {
      await workspaceFileSystem.createDocument(note, path);
      return await database.notes.get(note.id).catch(() => undefined) ?? note;
    },
    setNotes,
    openTab: workspaceSession.commands.openTab,
    getWorkspaceSnapshot: workspaceSession.commands.getSnapshot,
    persistWorkspace,
    refreshFileNodes,
    setStorageError,
  }), [
    activeNote, notes, requestWorkspaceConfirmation, documentSave.invalidatePendingSave,
    workspaceSession.commands, persistWorkspace, refreshFileNodes,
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
    documentOpen: documentOpenWorkflowDependencies,
    noteDocumentOperations: noteDocumentOperationsDependencies,
    onStartupPreferencesLoaded: handleStartupPreferencesLoaded,
    onStartupLoaded: handleStartupLoaded,
    onStartupError: handleStartupError,
    onStartupComplete: handleStartupComplete,
  });


  const refreshRemoteDocument = applicationController.remote.refreshDocument;
  inspectRemoteRepositoryRef.current = applicationController.remote.inspectRemoteRepository;
  autoRefreshRemoteRepositoryRef.current = applicationController.remote.autoRefreshRemoteRepository;
  refreshRemoteDocumentRef.current = refreshRemoteDocument;


  // A cached GitHub workspace must not stay stale until logout. Check the
  // branch head on load/repository switch, when the app becomes visible or
  // regains focus, when connectivity returns, and once a minute while
  // visible. The controller dedupes via remoteChecking and reads the tree
  // only when the head moved; local dirty work is preserved/conflicted.
  useEffect(() => {
    if (!workspace || saveState === 'loading' || activeRepository.id !== activeRepositoryId) return;
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || !readGitHubAccessToken()) {
      autoCheckRepositoryRef.current = null;
      repositoryPickerWasOpenRef.current = githubConnectionOpen;
      return;
    }
    if (githubConnectionOpen) {
      repositoryPickerWasOpenRef.current = true;
      return;
    }
    const pickerJustClosed = repositoryPickerWasOpenRef.current;
    repositoryPickerWasOpenRef.current = false;
    // Workspace identity changes on ordinary tab/edit commands; those are not
    // a reason to hit GitHub. Only load, repository switch, and closing the
    // repository picker (reconnecting the same repository) check here.
    if (autoCheckRepositoryRef.current === activeRepositoryId && !pickerJustClosed) return;
    autoCheckRepositoryRef.current = activeRepositoryId;
    lastAutoRemoteCheckRef.current = Date.now();
    if (!autoRemoteCheckInFlightRef.current) {
      autoRemoteCheckInFlightRef.current = (autoRefreshRemoteRepositoryRef.current?.() ?? Promise.resolve())
        .finally(() => { autoRemoteCheckInFlightRef.current = null; });
    }
  }, [activeRepository, activeRepositoryId, githubConnectionOpen, saveState, workspace]);

  useEffect(() => {
    const checkOnReturn = (force = false) => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastAutoRemoteCheckRef.current < 15_000) return;
      lastAutoRemoteCheckRef.current = now;
      if (!autoRemoteCheckInFlightRef.current) {
        autoRemoteCheckInFlightRef.current = (autoRefreshRemoteRepositoryRef.current?.() ?? Promise.resolve())
          .finally(() => { autoRemoteCheckInFlightRef.current = null; });
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkOnReturn();
    };
    const onOffline = () => { wasOfflineRef.current = true; };
    const onOnline = () => {
      const force = wasOfflineRef.current;
      wasOfflineRef.current = false;
      checkOnReturn(force);
    };
    const onFocus = () => checkOnReturn();
    window.addEventListener('focus', onFocus);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const interval = window.setInterval(() => checkOnReturn(), 60_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(interval);
    };
  }, []);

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

  const requestBinarySave = useCallback((documentId: string, publishToGitHub: boolean): Promise<void> => {
    const document = binaryDocumentRecords[documentId];
    if (!document || workingTreeCommitting) return Promise.resolve();
    if (publishToGitHub && !binaryUiState[documentId]?.dirty) {
      return saveActiveDocumentToGitHub(documentId, 'binary');
    }
    if (!publishToGitHub && !binaryUiState[documentId]?.dirty) return Promise.resolve();
    if (publishToGitHub) pendingBinaryGitHubSaveRef.current.add(documentId);
    const waiter = new Promise<void>((resolve, reject) => {
      const waiters = binarySaveWaitersRef.current.get(documentId) ?? [];
      waiters.push({ resolve, reject });
      binarySaveWaitersRef.current.set(documentId, waiters);
    });
    setBinaryUiState(current => ({ ...current, [documentId]: { ...(current[documentId] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 }), saveState: 'saving' } }));
    setBinarySaveRequests(current => ({ ...current, [documentId]: (current[documentId] ?? 0) + 1 }));
    return waiter;
  }, [binaryDocumentRecords, binaryUiState, saveActiveDocumentToGitHub, workingTreeCommitting]);

  const saveActiveDocumentFromShortcut = useCallback(async (): Promise<void> => {
    if (workingTreeCommitting || saveState === 'loading' || saveState === 'saving') return;
    const activeDocumentId = activeTab ? workspaceTabDocumentId(activeTab) : null;
    if (!activeDocumentId || staleConflicts.some(conflict => conflict.documentId === activeDocumentId)) return;
    try {
      if (activeNote) {
        if (activeNote.repositoryId === LOCAL_REPOSITORY_ID) {
          await flushPendingNoteSaves();
          return;
        }
        if (activeTab?.repositoryId !== activeRepositoryId) return;
        if (activeNote.syncState === 'clean'
          && !dirtyNoteIds.current.has(activeNote.id)
          && !dirtyTitleNoteIds.current.has(activeNote.id)) return;
        await saveActiveDocumentToGitHub(activeNote.id, 'note');
        return;
      }
      if (!activeBinaryDocument || !activeBinaryHandler?.capabilities.edit) return;
      if (activeBinaryUi?.saveState === 'saving') return;
      const remote = activeBinaryDocument.repositoryId !== LOCAL_REPOSITORY_ID;
      if (remote && activeTab?.repositoryId !== activeRepositoryId) return;
      if (remote && !activeBinaryUi?.dirty && activeBinaryDocument.syncState === 'clean') return;
      await requestBinarySave(activeBinaryDocument.id, remote);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти документ.');
    }
  }, [
    activeBinaryDocument, activeBinaryHandler, activeBinaryUi, activeNote, activeRepositoryId,
    activeTab, dirtyNoteIds, dirtyTitleNoteIds, flushPendingNoteSaves, requestBinarySave,
    saveActiveDocumentToGitHub, saveState, setStorageError, staleConflicts, workingTreeCommitting,
  ]);

  const saveShortcutOverlayOpen = settingsOpen || helpOpen || githubConnectionOpen
    || templateDialogOpen || searchOpen || Boolean(workspaceDialog)
    || Boolean(linkRewriteProgress) || Boolean(attachmentsNoteId) || accountMenuOpen;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      // Capture before the Office/HTML viewer's own Ctrl+S handler: the
      // shortcut must mean the document header's main Save action (local
      // persist, or persist + single-file GitHub commit), never the
      // browser's Save Page dialog and never a viewer-only local save.
      event.preventDefault();
      event.stopPropagation();
      if (shouldRunSaveShortcut(event, event.target, saveShortcutOverlayOpen)) {
        void saveActiveDocumentFromShortcut();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [saveActiveDocumentFromShortcut, saveShortcutOverlayOpen]);

  const binaryUiStateRef = useRef(binaryUiState);
  binaryUiStateRef.current = binaryUiState;
  const binaryDocumentRecordsRef = useRef(binaryDocumentRecords);
  binaryDocumentRecordsRef.current = binaryDocumentRecords;
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;

  const hasUnsavedWorkLocal = useCallback(() => (
    dirtyNoteIds.current.size > 0
    || dirtyTitleNoteIds.current.size > 0
    || pausedNoteIdsRef.current.size > 0
    || saveStateRef.current === 'pending'
    || saveStateRef.current === 'saving'
    || Object.values(binaryUiStateRef.current).some(state => state.dirty || state.saveState === 'saving' || state.saveState === 'error')
  ), [dirtyNoteIds, dirtyTitleNoteIds, pausedNoteIdsRef]);

  useEffect(() => registerUnsavedWork({
    hasUnsaved: hasUnsavedWorkLocal,
    flushLocal: async () => {
      // flushSave refuses while an autosave is in flight; wait it out first.
      for (let attempt = 0; attempt < 50 && saveStateRef.current === 'saving'; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 100));
      }
      await flushPendingNoteSaves();
      const dirtyBinary = Object.values(binaryDocumentRecordsRef.current)
        .filter(document => binaryUiStateRef.current[document.id]?.dirty);
      const results = await Promise.allSettled(
        dirtyBinary.map(document => requestBinarySave(document.id, false)),
      );
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    },
  }), [flushPendingNoteSaves, hasUnsavedWorkLocal, requestBinarySave]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (consumeAllowUnload()) return;
      if (!hasUnsavedWorkLocal()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedWorkLocal]);

  useEffect(() => onServiceWorkerUpdateDeferred(() => setUpdateDeferred(true)), []);
  useEffect(() => onSessionFlushFailed(() => setSessionFlushFailed(true)), []);

  const unsavedBinaryDocuments = useMemo(() => Object.values(binaryDocumentRecords)
    .filter(document => document.repositoryId === activeRepositoryId
      && (binaryUiState[document.id]?.dirty || binaryUiState[document.id]?.saveState === 'error'))
    .map(document => ({ id: document.id, path: document.path ?? document.title })),
  [activeRepositoryId, binaryDocumentRecords, binaryUiState]);
  const gitChangeCount = useMemo(() => {
    const counted = new Set(workingTreeChanges.map(change => change.documentId).filter(Boolean));
    const extra = unsavedBinaryDocuments.filter(document => !counted.has(document.id)).length;
    return workingTreeChanges.length + extra;
  }, [unsavedBinaryDocuments, workingTreeChanges]);

  const { createFolder, renameTreeNode, renameTreeNodeTo, moveTreeNode, moveTreeNodes, deleteTreeNode, deleteTreeNodes } = applicationController.tree;
  const { createOfficeDocument, importBinaryDocument, importExternalFiles, saveBinaryDocument, deleteActiveBinaryDocument } = applicationController.binaryDocuments;
  const { openBinaryDocument, openFileNode, openWorkspaceLink } = applicationController.documentOpen;

  // Global drop guard: a file dropped outside the tree/editor must import
  // into the selected folder (named in the report), never navigate the
  // browser away from GitNotes. Tree/editor handlers stopPropagation.
  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (event: DragEvent) => { if (hasFiles(event)) event.preventDefault(); };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (!activeRepositoryId || saveState === 'loading') return;
      const target = selectedFolderPath
        || (activeRepositoryId === LOCAL_REPOSITORY_ID ? 'Documents' : '');
      void collectExternalDropFiles(event.dataTransfer!).then(files => {
        if (files.length) void importExternalFiles(files, target);
      });
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [activeRepositoryId, importExternalFiles, saveState, selectedFolderPath]);

  const renameActiveNote = useCallback(async (enteredName: string): Promise<string | null> => {
    if (!activeNote?.path) return 'Нотатка не має файла у робочому просторі.';
    if (activeTab?.repositoryId !== activeRepositoryId) {
      return 'Нотатка з неактивного репозиторію: перейменування недоступне, доки не перемкнетеся на нього.';
    }
    const node = fileNodes.find(item => item.documentId === activeNote.id && item.path === activeNote.path)
      ?? fileNodes.find(item => item.path === activeNote.path);
    if (!node) return 'Файл нотатки не знайдено у дереві робочого простору.';
    try {
      const suffix = splitWorkspaceRenameName(node.name, 'file').suffix || '.md';
      const composed = composeWorkspaceCreateName({ enteredName, extension: suffix });
      if (composed.name === node.name) return null;
      const collision = findWorkspaceNameCollision(
        composed.name,
        fileNodes
          .filter(item => item.parentPath === node.parentPath && item.path !== node.path)
          .map(item => item.name),
      );
      if (collision) {
        return collision === composed.name
          ? `У цій папці вже є елемент «${composed.name}». Виберіть іншу назву.`
          : `У цій папці вже є «${collision}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`;
      }
      return await renameTreeNodeTo(node, composed.name);
    } catch (error) {
      return error instanceof Error ? error.message : 'Назва неприпустима.';
    }
  }, [activeNote, activeRepositoryId, activeTab, fileNodes, renameTreeNodeTo]);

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

  const { deleteActiveNote } = applicationController.noteDocuments;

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

  const noteDownloadInFlightRef = useRef(false);
  const downloadNote = useCallback(async (note: DocumentRecord): Promise<void> => {
    if (noteDownloadInFlightRef.current) return;
    noteDownloadInFlightRef.current = true;
    try {
      const references = findLocalAttachmentReferences(note.content);
      if (references.length > 0) {
        const records = await noteAttachmentStore
          .listByIds(references.map(reference => reference.id))
          .catch(() => []);
        const confirmation = localAttachmentDownloadConfirmation(note, records, {
          localWorkspace: note.repositoryId === LOCAL_REPOSITORY_ID,
        });
        if (confirmation && !await requestWorkspaceConfirmation(confirmation)) return;
      }
      downloadDocument(
        new Blob([note.content], { type: 'text/markdown;charset=utf-8' }),
        note.path ? workspacePathName(note.path) : `${note.title || 'Без назви'}.md`,
      );
    } finally {
      noteDownloadInFlightRef.current = false;
    }
  }, [requestWorkspaceConfirmation]);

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
    const before = notesRef.current.find(note => note.id === noteId);
    if (!before || before.content === content) return;
    // First edit of a burst from a clean state fixes the baseline content;
    // later keystrokes compare against it, not only against the previous
    // editor state. A note loaded already dirty has no captured baseline
    // here: startup healing by Git blob SHA covers the phantom case.
    if (!dirtyNoteIds.current.has(noteId)
      && (before.syncState === 'clean' || before.syncState === 'local')) {
      captureCleanContent(noteId, before.content);
    }
    if (before.syncState !== 'conflict' && getCleanContent(noteId) === content) {
      // Typed back to exactly the baseline: not a change. Clear content
      // dirtiness (title dirtiness stays separate), restore the clean
      // syncState so Working Tree and the save button agree, and persist
      // the clean state autosave may have overwritten with the edit.
      clearContentDirty(noteId);
      const restored: DocumentRecord = {
        ...before,
        content,
        syncState: before.repositoryId === LOCAL_REPOSITORY_ID || !before.baseSha ? 'local' : 'clean',
        updatedAt: Date.now(),
      };
      setNotes(current => current.map(note => note.id === noteId ? restored : note));
      setSaveState('pending');
      void persistReturnedToBaseline(restored, getDirtyGeneration(noteId));
      return;
    }
    markContentDirty(noteId, documentVersionOf(before));
    setNotes(current => current.map(note => note.id === noteId
      ? {
        ...note,
        content,
        syncState: note.repositoryId === LOCAL_REPOSITORY_ID
          ? 'local'
          : note.path ? (note.syncState === 'conflict' ? 'conflict' : 'dirty') : 'local',
        updatedAt: Date.now(),
      }
      : note));
  }, [captureCleanContent, clearContentDirty, dirtyNoteIds, getCleanContent, getDirtyGeneration, markContentDirty, persistReturnedToBaseline, setSaveState]);

  const handleScrollPositionChange = useCallback((documentId: string, position: DocumentScrollPosition) => {
    if (!notes.some(note => note.id === documentId)) return;
    scrollPositionsRef.current.set(documentId, position);
  }, [notes]);

  const { selectLocalWorkspace, connectGitHubRepository } = applicationController.repository;
  const { logout } = applicationController;
  const { inspectRemoteRepository, refreshRemoteRepository, resolveRemoteConflict } = applicationController.remote;

  const createWorkingTreeCommit = applicationController.githubCommits.createWorkingTreeCommit;

  const discardUnpublishedChange = async (change: WorkingTreeChange): Promise<void> => {
    if (workingTreeCommitting || discardingChangeId) return;
    const confirmation = discardChangeConfirmation(change);
    const confirmed = await requestWorkspaceConfirmation({
      title: confirmation.title,
      message: confirmation.message,
      details: confirmation.details,
      confirmLabel: confirmation.confirmLabel,
      danger: change.kind !== 'deleted',
    });
    if (!confirmed) return;
    setDiscardingChangeId(change.id);
    setWorkingTreeError(null);
    try {
      if (change.documentId && binaryUiState[change.documentId]?.dirty) {
        throw new Error('Спочатку збережіть відкритий документ, потім скасовуйте зміну.');
      }
      await flushPendingNoteSaves();
      const result = await discardWorkingTreeChange(activeRepositoryId, change, async sha => {
        const token = readGitHubAccessToken();
        if (!token || !activeRepository) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
        const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
        return base64ToBytes((await client.getBlobBase64(sha)).contentBase64);
      });
      const affectedId = result.removedDocumentId ?? result.updatedDocumentId ?? result.restoredDocumentId;
      if (affectedId) {
        editorStatesRef.current.delete(affectedId);
        scrollPositionsRef.current.delete(affectedId);
        dirtyNoteIds.current.delete(affectedId);
        dirtyTitleNoteIds.current.delete(affectedId);
      }
      if (result.removedDocumentId) {
        workspaceSession.commands.closeTab(`note:${result.removedDocumentId}`);
        workspaceSession.commands.closeTab(`binary:${result.removedDocumentId}`);
        setBinaryDocumentRecords(current => Object.fromEntries(
          Object.entries(current).filter(([id]) => id !== result.removedDocumentId),
        ));
        setBinaryUiState(current => Object.fromEntries(
          Object.entries(current).filter(([id]) => id !== result.removedDocumentId),
        ));
        persistWorkspace();
      }
      if (result.updatedDocumentId && binaryDocumentRecords[result.updatedDocumentId]) {
        const refreshed = await binaryDocumentSource.read(result.updatedDocumentId).catch(() => null);
        if (refreshed) {
          setBinaryDocumentRecords(current => ({ ...current, [refreshed.id]: refreshed }));
        }
      }
      const metadata = await documentSource.list();
      const refreshedNotes = await Promise.all(metadata.map(async meta => ({ ...meta, ...await documentSource.read(meta.id) })));
      setNotes(refreshedNotes.filter(note => note.repositoryId === activeRepositoryId));
      await refreshFileNodes();
      await refreshWorkingTree(() => readWorkingTree(activeRepositoryId)).catch(() => undefined);
      // Discarding the change makes its undo notice obsolete too.
      clearCommittedUndoEntries(activeRepositoryId,
        change.previousPath ? [change.path, change.previousPath] : [change.path]);
      setWorkingTreeNotice(change.kind === 'deleted'
        ? `Файл «${change.path}» відновлено з GitHub.`
        : `Зміну «${change.path}» скасовано.`);
    } catch (error) {
      setWorkingTreeError(humanizeUserErrorMessage(error instanceof Error ? error.message : 'Не вдалося скасувати зміну.'));
    } finally {
      setDiscardingChangeId(null);
    }
  };

  const isRemoteRepository = Boolean(activeRepositoryId && activeRepositoryId !== LOCAL_REPOSITORY_ID);


  const shellRegions = {
    header: (
      <AppHeader
        navigation={{ sidebarOpen, onToggleSidebar: toggleSidebar }}
        repository={{
          name: activeRepository.name,
          owner: isRemoteRepository ? activeRepository.owner : undefined,
          branch: isRemoteRepository ? activeRepository.selectedBranch ?? activeRepository.defaultBranch : undefined,
          isRemote: isRemoteRepository,
          isPrivate: activeRepository.isPrivate,
          canPush: activeRepository.canPush,
          archived: activeRepository.archived,
          pickerOpen: githubConnectionOpen,
          onOpenPicker: () => setGithubConnectionOpen(true),
        }}
        activity={{
          busy: saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0,
          saveState: Object.values(binaryUiState).some(state => state.saveState === 'saving') ? 'saving'
            : saveState === 'saved' && Object.values(binaryUiState).some(state => state.dirty) ? 'pending'
            : saveState,
          unpublishedCount: isRemoteRepository ? gitChangeCount : 0,
          searchWarmup,
          onOpenWorkingTree: () => { setSidebarOpen(true); setSidebarView('git'); },
        }}
        search={{ disabled: saveState === 'loading' || !activeRepositoryId, onOpen: () => setSearchOpen(true) }}
        account={{
          menuRef: accountMenuRef,
          open: accountMenuOpen,
          onToggle: () => setAccountMenuOpen(value => !value),
          onHelp: () => setHelpOpen(true),
          onSettings: () => setSettingsOpen(true),
          onLogout: (mode: 'github' | 'all') => { setAccountMenuOpen(false); void logout(mode); },
          hasGitHubToken: Boolean(readGitHubAccessToken()),
          login: githubUser?.login ?? null,
          avatarUrl: githubUser?.avatar_url ?? null,
          logoutDisabled: logoutInProgress || saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0 || githubConnectionOpen || Object.values(binaryUiState).some(state => state.saveState === 'saving'),
          logoutLabel: logoutInProgress ? 'Вихід…' : 'Вийти з GitHub',
        }}
      />
    ),
    notice: (
      staleConflicts.length > 0 ? (
        <div className="storage-notice undo-notice" role="alert">
          <span>
            {staleConflicts.length === 1
              ? `«${staleConflicts[0].localPath ?? staleConflicts[0].localTitle}» змінено або видалено в іншому вікні. Ваша версія ще не збережена й існує тільки тут.`
              : `${staleConflicts.length} документи змінено або видалено в іншому вікні. Ваші версії ще не збережені й існують тільки тут.`}
          </span>
          <button type="button" onClick={() => enqueueStaleConflict(staleConflicts[0])}>Вибрати версію</button>
        </div>
      ) : sessionEnded ? (
        <div className="storage-notice undo-notice" role="alert">
          <span><strong>Сесію GitHub завершено.</strong> Ви в локальному просторі; локальні файли на місці. Зміни GitHub-просторів, ще не збережені на GitHub, залишаться в цьому браузері до входу тим самим акаунтом або очищення даних.</span>
          <a href="/auth/login">Увійти знову</a>
          <button type="button" onClick={() => setSessionEnded(false)}>Зрозуміло</button>
        </div>
      ) : sessionFlushFailed ? (
        <div className="storage-notice undo-notice" role="alert">
          <span>Сесію GitHub завершено, але не всі відкриті документи вдалося зберегти локально. Збережіть їх вручну, потім увійдіть знову.</span>
          <a href="/">До входу</a>
        </div>
      ) : updateDeferred ? (
        <div className="storage-notice undo-notice" role="status">
          <span>Є оновлення GitNotes. Збережіть відкриті документи й оновіть сторінку, щоб не втратити незбережені зміни.</span>
          <button type="button" onClick={() => window.location.reload()}>Оновити зараз</button>
        </div>
      ) : (
        <>
          {storageError ? <div className="storage-error" role="alert"><pre>{storageError}</pre><button type="button" className="storage-error-copy" aria-label="Копіювати діагностику" onClick={() => { if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(storageError); }}><Copy size={14} />Копіювати</button></div> : null}
          {undoEntries.length > 0 ? (
            <div className="undo-stack" aria-label="Дії, які можна скасувати">
              {undoEntries.map(entry => {
                const otherWorkspace = Boolean(entry.workspaceId && entry.workspaceId !== activeRepositoryId);
                const repository = workspace?.repositories.find(item => item.id === entry.workspaceId);
                const workspaceLabel = entry.workspaceId === LOCAL_REPOSITORY_ID
                  ? 'локальний простір'
                  : repository ? `${repository.owner}/${repository.name}` : 'інший робочий простір';
                return (
                  <div className="storage-notice undo-notice" role="status" key={entry.id}>
                    <span>{entry.message}{otherWorkspace ? ` (${workspaceLabel}; поверніться туди, щоб скасувати)` : ''}</span>
                    <button type="button" disabled={otherWorkspace || undoBusyIds.has(entry.id)} onClick={() => void runUndoEntry(entry)}>
                      {undoBusyIds.has(entry.id) ? 'Скасування…' : 'Скасувати'}
                    </button>
                    <button type="button" aria-label={`Закрити: ${entry.message}`} disabled={undoBusyIds.has(entry.id)} onClick={() => setUndoEntries(current => current.filter(item => item.id !== entry.id))}>×</button>
                  </div>
                );
              })}
            </div>
          ) : null}
          {storageNotice ? <div className="storage-notice" role="status">{storageNotice}</div> : null}
        </>
      )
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
          onCreateFromTemplate: () => setTemplateDialogOpen(true),
          onCreateOffice: kind => void createOfficeDocument(kind),
          onCreateFolder: () => void createFolder(),
          onImportClick: () => fileInputRef.current?.click(),
          disabled: saveState === 'loading' || !activeRepositoryId,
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
          onMoveMany: (nodes, target) => void moveTreeNodes(nodes, target),
          onDeleteMany: nodes => void deleteTreeNodes(nodes),
          sort: preferences.fileTreeSort,
          onSortChange: fileTreeSort => updatePreferences({ ...preferences, fileTreeSort }),
          onDropExternalFiles: (files, target) => void importExternalFiles(files, target),
          remoteWorkspace: isRemoteRepository,
          disabled: saveState === 'loading' || saveState === 'saving' || workingTreeCommitting,
          loadingPaths: remoteOpen.loadingPaths,
          changeStatusByPath: fileChangeStatusByPath,
        }}
        workingTree={{
          changes: workingTreeChanges,
          unsavedDocuments: unsavedBinaryDocuments,
          onSaveUnsavedDocument: documentId => { void requestBinarySave(documentId, true); },
          changeCount: gitChangeCount,
          loading: workingTreeLoading,
          error: workingTreeError,
          notice: workingTreeNotice,
          committing: workingTreeCommitting,
          onCommit: () => void createWorkingTreeCommit(),
          onDiscardChange: change => void discardUnpublishedChange(change),
          discardingChangeId,
          onLoadDiff: async change => {
            const isPlainText = isPlainTextFormatId(resolveDocumentOpenTarget(change.path).format.id);
            if (change.documentKind === 'binary' && !isPlainText) return { binary: true as const };
            const note = notes.find(n => n.id === change.documentId) ?? notes.find(n => n.path === change.path);
            let before = '';
            if (change.baseSha && activeRepository) {
              const token = readGitHubAccessToken();
              if (!token) throw new Error('no token');
              const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
              before = decodePlainTextBytes(base64ToBytes((await client.getBlobBase64(change.baseSha)).contentBase64)).text;
            }
            let after = before;
            if (change.kind === 'deleted') after = '';
            else if (note) after = note.content;
            else if (isPlainText && change.documentId) {
              const stored = binaryDocumentRecords[change.documentId]
                ?? await binaryDocumentSource.read(change.documentId).catch(() => null);
              if (stored) after = (await decodePlainTextBlob(stored.content)).text;
            }
            return { before, after };
          },
          onLoadConflictDiff: async change => {
            const textPath = ['markdown', 'text', 'html', 'csv'].includes(resolveDocumentOpenTarget(change.path).format.id);
            if (!textPath) return { binary: true as const };
            const note = notes.find(n => n.path === change.path);
            let local = note?.content ?? '';
            if (!note) {
              const stored = Object.values(binaryDocumentRecords).find(item => item.path === change.path && item.repositoryId === activeRepositoryId)
                ?? await binaryDocumentSource.list()
                  .then(metas => metas.find(item => item.path === change.path && item.repositoryId === activeRepositoryId))
                  .then(meta => meta ? binaryDocumentSource.read(meta.id) : null)
                  .catch(() => null);
              if (stored) local = (await decodePlainTextBlob(stored.content)).text;
            }
            let remote = '';
            if (change.remoteSha && activeRepository) {
              const token = readGitHubAccessToken();
              if (!token) throw new Error('no token');
              const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
              remote = decodePlainTextBytes(base64ToBytes((await client.getBlobBase64(change.remoteSha)).contentBase64)).text;
            }
            return { local, remote };
          },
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
          tabWidth: preferences.tabWidth,
          indentationStyle: preferences.indentationStyle,
          spellcheck: preferences.spellcheck,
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
            const openSelectedTab = () => {
              workspaceSession.commands.selectTab(tab.id);
              persistWorkspace();
              if (workspaceTabDocumentType(tab) === 'note') {
                const selected = notes.find(item => item.id === documentId);
                if (selected) openNote(selected);
              } else {
                void openBinaryDocument(documentId);
              }
            };
            if (tab.repositoryId === LOCAL_REPOSITORY_ID && activeRepositoryId !== LOCAL_REPOSITORY_ID) {
              // Clicking a preserved local tab is an explicit switch into
              // the secondary workspace, so activate its tree too.
              void selectLocalWorkspace().then(openSelectedTab).catch(error => {
                setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити локальний робочий простір.');
              });
              return;
            }
            openSelectedTab();
          },
          onCloseTab: closeTab,
          onSaveBinary: requestBinarySave,
          onDiscardBinary: documentId => void discardActiveDocument(documentId, 'binary'),
          onDeleteBinary: () => {
            const node = activeBinaryDocument?.path
              ? fileNodes.find(item => item.documentId === activeBinaryDocument.id && item.path === activeBinaryDocument.path)
              : undefined;
            void (node ? deleteTreeNode(node) : deleteActiveBinaryDocument());
          },
          onDownloadBinary: (document, viewer) => {
            if (viewer === 'office' || viewer === 'html' || viewer === 'text') {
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
              const forced = pendingForceBinarySaveRef.current.get(documentId);
              pendingForceBinarySaveRef.current.delete(documentId);
              await saveBinaryDocument(documentId, content, forced);
            } catch (error) {
              pendingBinaryGitHubSaveRef.current.delete(documentId);
              const waiters = binarySaveWaitersRef.current.get(documentId) ?? [];
              binarySaveWaitersRef.current.delete(documentId);
              waiters.forEach(waiter => waiter.reject(error));
              if (error instanceof StaleDocumentWriteError) {
                const known = binaryDocumentRecords[documentId];
                enqueueStaleConflict({
                  documentId,
                  kind: 'binary',
                  current: error.current,
                  localTitle: known?.title ?? 'Документ',
                  localPath: known?.path,
                  localContent: content,
                });
              }
              throw error;
            }
            if (pendingBinaryGitHubSaveRef.current.delete(documentId)) {
              await saveActiveDocumentToGitHub(documentId, 'binary');
            }
            const waiters = binarySaveWaitersRef.current.get(documentId) ?? [];
            binarySaveWaitersRef.current.delete(documentId);
            waiters.forEach(waiter => waiter.resolve());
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
          onDeleteNote: () => {
            const node = activeNote?.path
              ? fileNodes.find(item => item.documentId === activeNote.id && item.path === activeNote.path)
              : undefined;
            void (node ? deleteTreeNode(node) : deleteActiveNote());
          },
          onDownloadNote: note => void downloadNote(note),
          onPrintNote: note => {
            void printMarkdownDocument(note.content, noteTitleFromPath(note.path, note.title || 'Без назви')).catch(error => setStorageError(error instanceof Error ? error.message : 'Не вдалося надрукувати нотатку.'));
          },
          onRenameNote: renameActiveNote,
          onOpenAttachments: setAttachmentsNoteId,
          onCreateNote: () => void createNote(),
          onSaveAsTemplate: () => void saveActiveAsTemplate(),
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
      <>
      {templateDialogOpen && (
        <TemplateDialog
          folderPath={selectedFolderPath}
          siblingNames={fileNodes.filter(node => node.parentPath === selectedFolderPath).map(node => node.name)}
          onCreate={createFromTemplate}
          onClose={() => setTemplateDialogOpen(false)}
        />
      )}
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
        settings={{
          open: settingsOpen, preferences, onChange: updatePreferences, onReset: resetPreferences,
          onDownloadLocalBackup: async () => {
            await flushPendingNoteSaves();
            const dirtyLocalBinary = Object.values(binaryDocumentRecordsRef.current)
              .filter(document => document.repositoryId === LOCAL_REPOSITORY_ID && binaryUiStateRef.current[document.id]?.dirty);
            const results = await Promise.allSettled(dirtyLocalBinary.map(document => requestBinarySave(document.id, false)));
            const failure = results.find(result => result.status === 'rejected');
            if (failure?.status === 'rejected') throw new Error('Не вдалося зберегти відкритий локальний документ перед архівуванням. Резервну копію не створено.');
            const backup = await import('../modules/backup/local-workspace-backup');
            const snapshot = await backup.loadLocalWorkspaceBackupSnapshot();
            const { blob, summary } = await backup.buildLocalWorkspaceBackup(snapshot);
            const { downloadDocument } = await import('../modules/documents/document-download');
            downloadDocument(blob, backup.localBackupFileName());
            const warnings = [
              summary.renamedCount ? `перейменовано через конфлікти назв: ${summary.renamedCount}` : '',
              summary.missingAttachmentCount ? `посилань на відсутні вкладення: ${summary.missingAttachmentCount}` : '',
              summary.missingDocumentCount ? `записів дерева без документа: ${summary.missingDocumentCount}` : '',
            ].filter(Boolean).join('; ');
            return `Архів завантажено: файлів ${summary.fileCount}, вкладень ${summary.attachmentCount}, папок ${summary.folderCount}, розмір ${Math.max(1, Math.round(summary.archiveSize / 1024))} КБ.${warnings ? ` Увага: ${warnings}. Деталі — у manifest всередині ZIP.` : ''}`;
          },
          onClose: () => setSettingsOpen(false),
        }}
        attachments={{
          note: activeNote,
          open: Boolean(activeNote && attachmentsNoteId === activeNote.id),
          isGitHubWorkspace: Boolean(activeNote && activeNote.repositoryId !== LOCAL_REPOSITORY_ID),
          onClose: () => setAttachmentsNoteId(null),
        }}
        search={{
          open: searchOpen,
          repositoryId: activeRepositoryId,
          notes,
          fileNodes,
          loadRemoteSource: async () => {
            if (!activeRepositoryId || activeRepositoryId === LOCAL_REPOSITORY_ID) return null;
            const token = readGitHubAccessToken();
            if (!token) return null;
            const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
            const manifest = await remoteManifestStore.get(activeRepositoryId, branch);
            if (!manifest) return null;
            const client = new GitHubClient(token, activeRepository.owner, activeRepository.name);
            return {
              files: manifest.files,
              readTextBlob: async (sha: string, options?: { force?: boolean; background?: boolean }) =>
                decodePlainTextBytes(base64ToBytes((await client.getBlobBase64(sha, options)).contentBase64)).text,
            };
          },
          onClose: () => setSearchOpen(false),
          onOpenResult: result => {
            setSearchOpen(false);
            if (result.documentType === 'note') {
              const note = notes.find(item => item.id === result.documentId);
              if (!note) {
                const node = fileNodes.find(item => item.path === result.path);
                if (node) void openFileNode(node);
              } else {
                openNote(note);
                setMode(current => current === 'preview' ? 'source' : current);
                setSearchNavigation({
                  id: ++searchNavigationSequenceRef.current,
                  documentId: note.id,
                  ranges: result.matchRanges,
                });
              }
            } else if (binaryDocumentRecords[result.documentId]) {
              void openBinaryDocument(result.documentId);
            } else {
              // Unopened remote file (e.g. .txt found by search): materialize
              // it through its tree node instead of a search-cache id.
              const node = fileNodes.find(item => item.path === result.path);
              if (node) void openFileNode(node);
            }
          },
        }}
      />
      </>
    ),
  };

  return (
    <AppShell
      appearance={{ density: preferences.density }}
      regions={shellRegions}
    />
  );

}
