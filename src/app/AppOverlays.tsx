import { lazy, Suspense } from 'react';
import type { AppPreferences } from '../modules/settings/preferences';
import type { DocumentRecord } from '../core/domain/document-source';
import type { WorkspaceActionDialogRequest, WorkspaceActionDialogResult, WorkspaceActionDialogProgressRequest } from '../modules/workspace/WorkspaceActionDialog';
import type { GitHubRepositorySelection } from '../modules/github/GitHubConnectionDialog';
import type { WorkspaceFileNode } from '../core/domain/workspace-file-system';
import type { RemoteSearchSource, WorkspaceSearchResult } from '../modules/search/search-service';
import { GitHubConnectionDialog } from '../modules/github/GitHubConnectionDialog';
import { WorkspaceActionDialog } from '../modules/workspace/WorkspaceActionDialog';
import { HelpDialog } from '../modules/help/HelpDialog';
import { SettingsDialog } from '../modules/settings/SettingsDialog';
import { NoteAttachmentsDialog } from '../modules/attachments/NoteAttachmentsDialog';

const SearchDialog = lazy(() => import('../modules/search/SearchDialog').then(module => ({ default: module.SearchDialog })));

export interface AppOverlaysProps {
  repository: {
    open: boolean;
    onConnect: (selection: GitHubRepositorySelection) => Promise<void>;
    onSelectLocal: () => Promise<void>;
    onClose: () => void;
  };
  workspaceAction: {
    request: WorkspaceActionDialogRequest | null;
    onResolve: (result: WorkspaceActionDialogResult) => void;
  };
  linkRewriteProgress: WorkspaceActionDialogProgressRequest | null;
  help: {
    open: boolean;
    onClose: () => void;
  };
  settings: {
    open: boolean;
    preferences: AppPreferences;
    onChange: (next: AppPreferences) => void;
    onReset: () => void;
    onDownloadLocalBackup: () => Promise<string>;
    onClose: () => void;
  };
  attachments: {
    note: DocumentRecord | null;
    open: boolean;
    isGitHubWorkspace?: boolean;
    onClose: () => void;
  };
  search: {
    open: boolean;
    repositoryId: string;
    notes: DocumentRecord[];
    fileNodes: WorkspaceFileNode[];
    loadRemoteSource: () => Promise<RemoteSearchSource | null>;
    onClose: () => void;
    onOpenResult: (result: WorkspaceSearchResult) => void;
  };
}

export function AppOverlays({ repository, workspaceAction, linkRewriteProgress, help, settings, attachments, search }: AppOverlaysProps) {
  return (
    <>
      {repository.open && <GitHubConnectionDialog onConnect={repository.onConnect} onSelectLocal={repository.onSelectLocal} onClose={repository.onClose} />}
      {workspaceAction.request && <WorkspaceActionDialog key={workspaceAction.request.id} request={workspaceAction.request} onResolve={workspaceAction.onResolve} />}
      {linkRewriteProgress && <WorkspaceActionDialog key={linkRewriteProgress.id} request={linkRewriteProgress} onResolve={() => undefined} />}
      {help.open && <HelpDialog onClose={help.onClose} />}
      {settings.open && <SettingsDialog preferences={settings.preferences} onChange={settings.onChange} onReset={settings.onReset} onDownloadLocalBackup={settings.onDownloadLocalBackup} onClose={settings.onClose} />}
      {attachments.open && attachments.note && <NoteAttachmentsDialog key={attachments.note.id} noteId={attachments.note.id} noteTitle={attachments.note.title} localOnlyWarning={attachments.isGitHubWorkspace} onClose={attachments.onClose} />}
      {search.open && (
        <Suspense fallback={<div className="workspace-search-loading" role="status">Завантаження пошуку…</div>}>
          <SearchDialog repositoryId={search.repositoryId} notes={search.notes} fileNodes={search.fileNodes} loadRemoteSource={search.loadRemoteSource} onClose={search.onClose} onOpenResult={search.onOpenResult} />
        </Suspense>
      )}
    </>
  );
}
