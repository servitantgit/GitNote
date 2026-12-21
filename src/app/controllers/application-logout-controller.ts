import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import { isPristineWelcomeNote } from '../welcome-note';

export type ApplicationLogoutSaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

export interface ApplicationLogoutState {
  saveState: ApplicationLogoutSaveState;
  binaryUiState: Record<string, { dirty: boolean; saveState: ApplicationLogoutSaveState }>;
  workingTreeCommitting: boolean;
  remoteChecking: boolean;
  remoteOpenLoadingCount: number;
  logoutInProgress: boolean;
  githubConnectionOpen: boolean;
  workspace: WorkspaceSnapshot | null;
  notes: DocumentRecord[];
}

export interface ApplicationLogoutConfirmation {
  title: string;
  message: string;
  details: string;
  confirmLabel: string;
  danger: boolean;
  warning: boolean;
}

export interface ApplicationLogoutControllerDependencies {
  localRepositoryId: string;
  getState(): ApplicationLogoutState;
  listBinaryDocuments(): Promise<Array<Pick<BinaryDocumentRecord, 'id' | 'repositoryId'>>>;
  readWorkingTree(repositoryId: string, notes: DocumentRecord[]): Promise<WorkingTreeChange[]>;
  countAttachments(): Promise<number>;
  requestConfirmation(options: ApplicationLogoutConfirmation): Promise<boolean>;
  setStorageError(message: string): void;
  setLogoutInProgress(value: boolean): void;
  lockDatabaseWrites(): void;
  unlockDatabaseWrites(): void;
  invalidatePendingSave(): void;
  invalidateRemoteOpen(): void;
  announceLogout(): void;
  clearBrowserData(): Promise<void>;
  clearAccessToken(): void;
  closeDatabase(): void;
  redirectToLogin(): void;
}

/** Owns the guarded logout workflow and its explicit unsaved-data confirmation. */
export function createApplicationLogoutController(
  dependencies: ApplicationLogoutControllerDependencies,
): { logout(): Promise<void> } {
  let inProgress = false;

  return {
    async logout() {
      const state = dependencies.getState();
      if (inProgress || state.logoutInProgress) return;

      const binarySaveInProgress = Object.values(state.binaryUiState).some(item => item.saveState === 'saving');
      if (state.saveState === 'saving' || binarySaveInProgress || state.workingTreeCommitting || state.remoteChecking
        || state.remoteOpenLoadingCount > 0 || state.githubConnectionOpen) {
        dependencies.setStorageError('Спочатку дочекайтеся завершення поточної операції, а потім вийдіть з акаунта.');
        return;
      }

      try {
        const binaryMetas = await dependencies.listBinaryDocuments();
        const repositoryIds = new Set<string>([
          dependencies.localRepositoryId,
          ...(state.workspace?.repositories.map(repository => repository.id) ?? []),
          ...state.notes.map(note => note.repositoryId),
          ...binaryMetas.map(document => document.repositoryId),
        ]);
        // Startup creates this untouched placeholder automatically. It is not user work and is recreated when needed.
        const workingTreeNotes = state.notes.filter(note => !isPristineWelcomeNote(note, dependencies.localRepositoryId));
        const repositoryIdList = [...repositoryIds];
        const changesByRepository = await Promise.all(
          repositoryIdList.map(repositoryId => dependencies.readWorkingTree(repositoryId, workingTreeNotes)),
        );
        const unpublishedChangeCount = changesByRepository.reduce(
          (total, changes, index) => total + (repositoryIdList[index] === dependencies.localRepositoryId ? 0 : changes.length),
          0,
        );
        const unsavedDocumentIds = new Set(
          changesByRepository.flatMap(changes => changes.map(change => change.documentId).filter((id): id is string => Boolean(id))),
        );
        for (const [id, binaryState] of Object.entries(state.binaryUiState)) {
          if (binaryState.dirty || binaryState.saveState === 'error') unsavedDocumentIds.add(id);
        }
        const attachmentCount = await dependencies.countAttachments();
        const unsavedDocumentCount = unsavedDocumentIds.size;
        const hasUnsavedData = unsavedDocumentCount > 0 || attachmentCount > 0;
        const details = [
          unpublishedChangeCount ? 'Змін ще не опубліковано на GitHub: ' + unpublishedChangeCount + '. Після виходу вони зникнуть назавжди.' : '',
          unsavedDocumentCount ? 'Документів із локальними змінами: ' + unsavedDocumentCount + '.' : '',
          attachmentCount ? 'Вкладень, які зараз зберігаються лише в браузері: ' + attachmentCount + '.' : '',
          'Після підтвердження буде очищено локальні документи, Blobs, індекси, manifests, Git-базові версії та стан робочого простору. Вміст репозиторіїв GitHub не змінюється.',
        ].filter(Boolean).join('\n\n');
        const confirmed = await dependencies.requestConfirmation({
          title: 'Вийти з акаунта?',
          message: hasUnsavedData
            ? 'Є зміни, які ще не опубліковано на GitHub. Якщо продовжити, їх буде видалено з цього браузера назавжди.'
            : 'Завершити сеанс і очистити локальний кеш GitNotes?',
          details,
          confirmLabel: 'Вийти й очистити дані',
          danger: true,
          warning: true,
        });
        if (!confirmed) return;

        inProgress = true;
        dependencies.setLogoutInProgress(true);
        dependencies.lockDatabaseWrites();
        dependencies.invalidatePendingSave();
        dependencies.invalidateRemoteOpen();
        dependencies.announceLogout();
        await dependencies.clearBrowserData();
        dependencies.clearAccessToken();
        dependencies.closeDatabase();
        dependencies.redirectToLogin();
      } catch (error) {
        inProgress = false;
        dependencies.unlockDatabaseWrites();
        dependencies.setLogoutInProgress(false);
        dependencies.setStorageError('Не вдалося безпечно завершити вихід. Повторіть спробу. ' + (error instanceof Error ? error.message : String(error)));
      }
    },
  };
}
