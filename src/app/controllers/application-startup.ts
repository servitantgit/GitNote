import type { AppPreferences } from '../../modules/settings/preferences';
import { DEMONSTRATION_NOTE_CONTENT, DEMONSTRATION_NOTE_PATH, DEMONSTRATION_NOTE_TITLE, isPristineDemonstrationNoteWithLegacyPath, isPristineWelcomeNote } from '../welcome-note';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';
import {
  prioritizeGitHubWorkspaceSnapshot,
  workspaceTabDocumentId,
  workspaceTabDocumentType,
  type WorkspaceRepository,
  type WorkspaceSnapshot,
  type WorkspaceTab,
} from '../../core/domain/workspace';

export interface ApplicationWorkspaceCommands {
  replaceWorkspace(snapshot: WorkspaceSnapshot | null): void;
  getSnapshot(): WorkspaceSnapshot;
  registerRepository(repository: WorkspaceRepository): void;
  closeTab(tabId: string): void;
  openTab(tab: WorkspaceTab): void;
}

export interface ApplicationStartupDependencies {
  /** True only for a verified GitHub session; signed-out startup stays local. */
  preferGitHubWorkspace?: boolean;
  ensureWorkspaceFolders(): Promise<void>;
  loadNotes(): Promise<DocumentRecord[]>;
  loadWorkspace(): Promise<WorkspaceSnapshot | undefined>;
  loadBinaryMetadata(): Promise<Array<Pick<BinaryDocumentRecord, 'id'>>>;
  loadPreferences(): Promise<AppPreferences>;
  createWelcomeNote(): DocumentRecord;
  updateWelcomeNote(note: DocumentRecord, title: string, content: string): Promise<DocumentRecord>;
  createDocument(note: DocumentRecord): Promise<DocumentRecord | void>;
  /** Rename the untouched generated demo note from its legacy UUID file name. Optional for tests/legacy wiring. */
  renameDemonstrationNoteFile?(note: DocumentRecord): Promise<DocumentRecord>;
  listWorkspaceTree(repositoryId: string): Promise<WorkspaceFileNode[]>;
  readBinaryDocument(documentId: string): Promise<BinaryDocumentRecord>;
  persistWorkspace(): Promise<void>;
}

export interface ApplicationStartupCallbacks {
  isCancelled?(): boolean;
  onPreferencesLoaded?(preferences: AppPreferences): void;
  onWorkspaceLoaded?(result: ApplicationStartupResult): void;
}

export interface ApplicationStartupResult {
  preferences: AppPreferences;
  notes: DocumentRecord[];
  fileNodes: WorkspaceFileNode[];
  binaryDocumentRecords: Record<string, BinaryDocumentRecord>;
}

/** Runs the initial workspace hydration against the Zustand session command boundary. */
export async function initializeApplicationWorkspace(
  commands: ApplicationWorkspaceCommands,
  dependencies: ApplicationStartupDependencies,
  callbacks: ApplicationStartupCallbacks = {},
): Promise<ApplicationStartupResult | null> {
  const isCancelled = callbacks.isCancelled ?? (() => false);
  await dependencies.ensureWorkspaceFolders();
  const [documentMetas, savedWorkspace, binaryMetas, preferences] = await Promise.all([
    dependencies.loadNotes(),
    dependencies.loadWorkspace(),
    dependencies.loadBinaryMetadata(),
    dependencies.loadPreferences(),
  ]);
  callbacks.onPreferencesLoaded?.(preferences);
  if (isCancelled()) return null;

  let notes = documentMetas;
  let migratedWelcomeNoteId: string | undefined;
  const legacyWelcomeNote = notes.find(note => isPristineWelcomeNote(note, 'local-workspace'));
  if (legacyWelcomeNote) {
    const updatedWelcomeNote = await dependencies.updateWelcomeNote(
      legacyWelcomeNote,
      DEMONSTRATION_NOTE_TITLE,
      DEMONSTRATION_NOTE_CONTENT,
    );
    notes = notes.map(note => note.id === updatedWelcomeNote.id ? updatedWelcomeNote : note);
    migratedWelcomeNoteId = updatedWelcomeNote.id;
  }
  const legacyDemoNote = notes.find(note => isPristineDemonstrationNoteWithLegacyPath(note, 'local-workspace'));
  if (legacyDemoNote && dependencies.renameDemonstrationNoteFile
    && !notes.some(note => note.path === DEMONSTRATION_NOTE_PATH)) {
    try {
      const renamed = await dependencies.renameDemonstrationNoteFile(legacyDemoNote);
      notes = notes.map(note => note.id === renamed.id ? renamed : note);
    } catch {
      // A failed cosmetic rename must never block startup; the note stays usable.
    }
  }
  if (notes.length === 0) {
    const welcomeNote = dependencies.createWelcomeNote();
    const created = await dependencies.createDocument(welcomeNote);
    notes = [created ?? welcomeNote];
  }

  const workspaceToRestore = preferences.restoreTabs
    ? savedWorkspace
    : savedWorkspace ? { ...savedWorkspace, tabs: [], activeTabId: null } : undefined;
  const workspaceWithUpdatedWelcomeTitle = workspaceToRestore && migratedWelcomeNoteId
    ? {
      ...workspaceToRestore,
      tabs: workspaceToRestore.tabs.map(tab => workspaceTabDocumentType(tab) === 'note'
        && workspaceTabDocumentId(tab) === migratedWelcomeNoteId
        ? { ...tab, title: DEMONSTRATION_NOTE_TITLE }
        : tab),
    }
    : workspaceToRestore;
  const emptyWorkspace: WorkspaceSnapshot = {
    repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null,
  };
  // Apply GitHub priority before publishing the restored snapshot, so a
  // signed-in reload never flashes the secondary local workspace first.
  commands.replaceWorkspace(dependencies.preferGitHubWorkspace
    ? prioritizeGitHubWorkspaceSnapshot(workspaceWithUpdatedWelcomeTitle ?? emptyWorkspace)
    : workspaceWithUpdatedWelcomeTitle ?? emptyWorkspace);
  if (!commands.getSnapshot().repositories.some(repository => repository.id === 'local-workspace')) {
    commands.registerRepository({
      id: 'local-workspace',
      owner: 'local',
      name: 'Локальний робочий простір',
      defaultBranch: 'main',
      selectedBranch: 'main',
    });
    if (dependencies.preferGitHubWorkspace) {
      // Registering the preserved local repository must not activate it in
      // a signed-in window with no connected GitHub repository yet.
      commands.replaceWorkspace(prioritizeGitHubWorkspaceSnapshot(commands.getSnapshot()));
    }
  }

  const validNoteIds = new Set(notes.map(note => note.id));
  const validBinaryIds = new Set(binaryMetas.map(document => document.id));
  for (const tab of [...commands.getSnapshot().tabs]) {
    if (tab.repositoryId !== 'local-workspace') continue;
    const documentId = workspaceTabDocumentId(tab);
    const valid = workspaceTabDocumentType(tab) === 'note'
      ? validNoteIds.has(documentId)
      : validBinaryIds.has(documentId);
    if (!valid) commands.closeTab(tab.id);
  }

  const restoredSnapshot = commands.getSnapshot();
  const activeExists = restoredSnapshot.tabs.some(tab => tab.id === restoredSnapshot.activeTabId);
  if (!dependencies.preferGitHubWorkspace && !activeExists && !savedWorkspace && notes[0]) {
    commands.openTab({
      id: `note:${notes[0].id}`,
      repositoryId: notes[0].repositoryId,
      branch: 'main',
      documentType: 'note',
      documentId: notes[0].id,
      noteId: notes[0].id,
      title: noteTitleFromPath(notes[0].path, notes[0].title || 'Без назви'),
      openedAt: Date.now(),
    });
  }

  const current = commands.getSnapshot();
  const openedBinary = await Promise.all(current.tabs
    .filter(tab => workspaceTabDocumentType(tab) === 'binary')
    .map(tab => dependencies.readBinaryDocument(workspaceTabDocumentId(tab))));
  const result: ApplicationStartupResult = {
    preferences,
    notes,
    fileNodes: await dependencies.listWorkspaceTree(current.activeRepositoryId ?? (dependencies.preferGitHubWorkspace ? '' : 'local-workspace')),
    binaryDocumentRecords: Object.fromEntries(openedBinary.map(document => [document.id, document])),
  };
  callbacks.onWorkspaceLoaded?.(result);
  await dependencies.persistWorkspace();
  return result;
}
