import type { AppPreferences } from '../../modules/settings/preferences';
import { DEMONSTRATION_NOTE_CONTENT, DEMONSTRATION_NOTE_TITLE, isLegacyPristineWelcomeNote } from '../welcome-note';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import {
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
  ensureWorkspaceFolders(): Promise<void>;
  loadNotes(): Promise<DocumentRecord[]>;
  loadWorkspace(): Promise<WorkspaceSnapshot | undefined>;
  loadBinaryMetadata(): Promise<Array<Pick<BinaryDocumentRecord, 'id'>>>;
  loadPreferences(): Promise<AppPreferences>;
  createWelcomeNote(): DocumentRecord;
  updateWelcomeNote(note: DocumentRecord, title: string, content: string): Promise<DocumentRecord>;
  createDocument(note: DocumentRecord): Promise<void>;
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

  let notes = [...documentMetas];
  const legacyWelcomeNote = notes.find(note => isLegacyPristineWelcomeNote(note, 'local-workspace'));
  if (legacyWelcomeNote) {
    const migratedNote = await dependencies.updateWelcomeNote(
      legacyWelcomeNote,
      DEMONSTRATION_NOTE_TITLE,
      DEMONSTRATION_NOTE_CONTENT,
    );
    notes = notes.map(note => note.id === migratedNote.id ? migratedNote : note);
  }
  let demoNote = !savedWorkspace ? notes.find(note =>
    note.repositoryId === 'local-workspace'
    && note.title === DEMONSTRATION_NOTE_TITLE
    && note.content === DEMONSTRATION_NOTE_CONTENT
    && note.path === `${note.id}.md`
    && note.syncState === 'local'
    && note.baseSha === undefined,
  ) : undefined;
  if (!savedWorkspace && !demoNote) {
    demoNote = dependencies.createWelcomeNote();
    await dependencies.createDocument(demoNote);
    notes = [...notes, demoNote];
  }

  const demonstrationNoteIds = new Set(notes
    .filter(note => note.repositoryId === 'local-workspace' && note.title === DEMONSTRATION_NOTE_TITLE)
    .map(note => note.id));
  const workspaceToRestore = savedWorkspace
    ? {
      ...savedWorkspace,
      tabs: (preferences.restoreTabs ? savedWorkspace.tabs : []).map(tab =>
        workspaceTabDocumentType(tab) === 'note' && demonstrationNoteIds.has(workspaceTabDocumentId(tab))
          ? { ...tab, title: DEMONSTRATION_NOTE_TITLE }
          : tab,
      ),
      activeTabId: preferences.restoreTabs ? savedWorkspace.activeTabId : null,
    }
    : undefined;
  commands.replaceWorkspace(workspaceToRestore ?? {
    repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null,
  });
  if (!commands.getSnapshot().repositories.some(repository => repository.id === 'local-workspace')) {
    commands.registerRepository({
      id: 'local-workspace',
      owner: 'local',
      name: 'Локальний робочий простір',
      defaultBranch: 'main',
      selectedBranch: 'main',
    });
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
  if (!activeExists && !savedWorkspace && demoNote) {
    commands.openTab({
      id: `note:${demoNote.id}`,
      repositoryId: demoNote.repositoryId,
      branch: 'main',
      documentType: 'note',
      documentId: demoNote.id,
      noteId: demoNote.id,
      title: DEMONSTRATION_NOTE_TITLE,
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
    fileNodes: await dependencies.listWorkspaceTree(current.activeRepositoryId ?? 'local-workspace'),
    binaryDocumentRecords: Object.fromEntries(openedBinary.map(document => [document.id, document])),
  };
  callbacks.onWorkspaceLoaded?.(result);
  await dependencies.persistWorkspace();
  return result;
}
