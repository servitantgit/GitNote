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

export type ApplicationLogoutMode = 'github' | 'all';

export interface ApplicationLogoutControllerDependencies {
  localRepositoryId: string;
  getState(): ApplicationLogoutState;
  listBinaryDocuments(): Promise<Array<Pick<BinaryDocumentRecord, 'id' | 'repositoryId' | 'title' | 'path'>>>;
  readWorkingTree(repositoryId: string, notes: DocumentRecord[]): Promise<WorkingTreeChange[]>;
  countAttachments(mode: ApplicationLogoutMode): Promise<number>;
  requestConfirmation(options: ApplicationLogoutConfirmation): Promise<boolean>;
  setStorageError(message: string): void;
  setLogoutInProgress(value: boolean): void;
  lockDatabaseWrites(): void;
  unlockDatabaseWrites(): void;
  invalidatePendingSave(): void;
  invalidateRemoteOpen(): void;
  announceLogout(): void;
  clearBrowserData(mode: ApplicationLogoutMode): Promise<void>;
  clearAccessToken(): void;
  closeDatabase(): void;
  redirectAfterLogout(mode: ApplicationLogoutMode): void;
}

/** A count alone does not tell the user what they are about to lose; list it, but bounded. */
const MAX_LISTED_CHANGES = 50;

function repositoryLabel(
  repositoryId: string,
  workspace: WorkspaceSnapshot | null,
  localRepositoryId: string,
): string {
  if (repositoryId === localRepositoryId) return 'Локальний робочий простір';
  const repository = workspace?.repositories.find(item => item.id === repositoryId);
  if (repository) {
    return `${repository.owner}/${repository.name} (гілка ${repository.selectedBranch ?? repository.defaultBranch})`;
  }
  const parsed = /^github:([^/]+)\/(.+)#(.+)$/.exec(repositoryId);
  if (parsed) {
    let branch = parsed[3];
    try { branch = decodeURIComponent(branch); } catch { /* keep the raw branch name */ }
    return `${parsed[1]}/${parsed[2]} (гілка ${branch})`;
  }
  return repositoryId;
}

function titleSuffix(path: string, title: string | undefined): string {
  if (!title) return '';
  const fileName = path.split('/').pop() ?? path;
  const stem = fileName.replace(/\.[^.]+$/, '');
  return title === stem || title === fileName ? '' : ` («${title}»)`;
}

function changeLabel(change: WorkingTreeChange, title: string | undefined, isLocal: boolean): string {
  if (isLocal) return title ? `• «${title}» — ${change.path}` : `• ${change.path}`;
  const kind = change.kind === 'added' ? 'додано'
    : change.kind === 'deleted' ? 'видалено локально'
      : change.kind === 'renamed'
        ? (change.modifiedAfterRename ? 'перейменовано й змінено' : 'перейменовано')
        : 'змінено';
  const path = change.kind === 'renamed' && change.previousPath
    ? `${change.previousPath} → ${change.path}`
    : change.path;
  return `• ${kind}: ${path}${titleSuffix(change.path, title)}`;
}

function remainingChangesLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'зміна'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'зміни'
      : 'змін';
  return `…і ще ${count} ${word}`;
}

/** Owns the guarded logout workflow and its explicit unsaved-data confirmation. */
export function createApplicationLogoutController(
  dependencies: ApplicationLogoutControllerDependencies,
): { logout(mode?: ApplicationLogoutMode): Promise<void> } {
  let inProgress = false;

  return {
    async logout(mode: ApplicationLogoutMode = 'github') {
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
          ...(mode === 'all' ? [dependencies.localRepositoryId] : []),
          ...(state.workspace?.repositories.map(repository => repository.id) ?? []),
          ...state.notes.map(note => note.repositoryId),
          ...binaryMetas.map(document => document.repositoryId),
        ].filter(repositoryId => mode === 'all' || repositoryId !== dependencies.localRepositoryId));
        // Startup creates this untouched placeholder automatically. It is not user work and is recreated when needed.
        const workingTreeNotes = state.notes.filter(note => !isPristineWelcomeNote(note, dependencies.localRepositoryId));
        const repositoryIdList = [...repositoryIds];
        const changesByRepository = await Promise.all(
          repositoryIdList.map(repositoryId => dependencies.readWorkingTree(repositoryId, workingTreeNotes)),
        );
        const titleByDocumentId = new Map<string, string>([
          ...state.notes.map(note => [note.id, note.title] as const),
          ...binaryMetas.map(document => [document.id, document.title] as const),
        ]);
        const listedDocumentIds = new Set(
          changesByRepository.flatMap(changes => changes.map(change => change.documentId).filter((id): id is string => Boolean(id))),
        );
        const unsavedDocumentIds = new Set(listedDocumentIds);
        // A dirty binary viewer edit may not be in the Working Tree yet; it is
        // still data the logout would delete, so name it under its repository.
        const extraBinaryByRepository = new Map<string, string[]>();
        let unpublishedChangeCount = changesByRepository.reduce(
          (total, changes, index) => total + (repositoryIdList[index] === dependencies.localRepositoryId ? 0 : changes.length),
          0,
        );
        for (const [id, binaryState] of Object.entries(state.binaryUiState)) {
          if (!binaryState.dirty && binaryState.saveState !== 'error') continue;
          unsavedDocumentIds.add(id);
          if (listedDocumentIds.has(id)) continue;
          const binary = binaryMetas.find(document => document.id === id);
          const repositoryId = binary?.repositoryId ?? dependencies.localRepositoryId;
          const isLocal = repositoryId === dependencies.localRepositoryId;
          const path = binary?.path ?? binary?.title ?? 'документ без назви';
          if (isLocal && mode === 'github') continue;
          const label = isLocal
            ? (binary?.title ? `• «${binary.title}» — ${path}` : `• ${path}`)
            : `• змінено, ще не збережено: ${path}${titleSuffix(path, binary?.title)}`;
          extraBinaryByRepository.set(repositoryId, [...(extraBinaryByRepository.get(repositoryId) ?? []), label]);
          if (!isLocal) unpublishedChangeCount += 1;
        }
        const orderedRepositoryIds = [
          ...repositoryIdList.filter(id => id !== dependencies.localRepositoryId),
          ...repositoryIdList.filter(id => id === dependencies.localRepositoryId),
          ...[...extraBinaryByRepository.keys()].filter(id => !repositoryIdList.includes(id)),
        ];
        const changeGroups = orderedRepositoryIds.flatMap(repositoryId => {
          const index = repositoryIdList.indexOf(repositoryId);
          const isLocal = repositoryId === dependencies.localRepositoryId;
          const labels = [
            ...(index >= 0 ? changesByRepository[index].map(change => changeLabel(
              change,
              change.documentId ? titleByDocumentId.get(change.documentId) : undefined,
              isLocal,
            )) : []),
            ...(extraBinaryByRepository.get(repositoryId) ?? []),
          ];
          return labels.length
            ? [{ label: repositoryLabel(repositoryId, state.workspace, dependencies.localRepositoryId), labels }]
            : [];
        });
        const totalListedChanges = changeGroups.reduce((total, group) => total + group.labels.length, 0);
        let shownChanges = 0;
        const changeList = changeGroups.flatMap(group => {
          const shown = group.labels.slice(0, Math.max(0, MAX_LISTED_CHANGES - shownChanges));
          shownChanges += shown.length;
          return shown.length ? [`${group.label}:`, ...shown] : [];
        });
        if (totalListedChanges > shownChanges) {
          changeList.push(remainingChangesLabel(totalListedChanges - shownChanges));
        }
        const attachmentCount = await dependencies.countAttachments(mode);
        const hasUnsavedData = unsavedDocumentIds.size > 0 || totalListedChanges > 0 || attachmentCount > 0;
        const details = [
          unpublishedChangeCount ? 'Змін ще не збережено на GitHub: ' + unpublishedChangeCount + '. Після виходу вони зникнуть назавжди.' : '',
          changeList.length ? 'Що саме зникне:\n' + changeList.join('\n') : '',
          attachmentCount ? 'Вкладень, які зараз зберігаються лише в браузері: ' + attachmentCount + '.' : '',
          mode === 'github'
            ? 'Буде очищено кеш і незбережені зміни GitHub-просторів у цьому браузері. Локальний робочий простір залишиться на цьому пристрої. Вміст репозиторіїв GitHub не змінюється.'
            : 'Після підтвердження буде очищено локальні документи, Blobs, індекси, manifests, Git-базові версії та стан робочого простору. Вміст репозиторіїв GitHub не змінюється.',
        ].filter(Boolean).join('\n\n');
        const confirmed = await dependencies.requestConfirmation({
          title: mode === 'github' ? 'Вийти з GitHub?' : 'Вийти й очистити всі дані?',
          message: unpublishedChangeCount
            ? 'Є зміни, які ще не збережено на GitHub. Якщо продовжити, їх буде видалено з цього браузера назавжди.'
            : hasUnsavedData
              ? mode === 'github'
                ? 'Кеш GitHub-просторів буде видалено з цього браузера. Локальний робочий простір залишиться.'
                : 'Є локальні дані, яких немає на GitHub. Якщо продовжити, їх буде видалено з цього браузера назавжди.'
              : mode === 'github'
                ? 'Завершити сеанс GitHub? Локальний робочий простір залишиться на цьому пристрої.'
                : 'Завершити сеанс і очистити всі локальні дані GitNotes?',
          details,
          confirmLabel: mode === 'github' ? 'Вийти з GitHub' : 'Вийти й очистити всі дані',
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
        await dependencies.clearBrowserData(mode);
        dependencies.clearAccessToken();
        dependencies.closeDatabase();
        dependencies.redirectAfterLogout(mode);
      } catch (error) {
        inProgress = false;
        dependencies.unlockDatabaseWrites();
        dependencies.setLogoutInProgress(false);
        dependencies.setStorageError('Не вдалося безпечно завершити вихід. Повторіть спробу. ' + (error instanceof Error ? error.message : String(error)));
      }
    },
  };
}
