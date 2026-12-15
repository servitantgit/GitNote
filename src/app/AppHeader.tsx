import type { RefObject } from 'react';
import { CircleHelp, GitBranch, LockKeyhole, LockKeyholeOpen, LogOut, PanelLeftClose, PanelLeftOpen, Search, Settings, UserRound } from 'lucide-react';

interface AppHeaderProps {
  navigation: {
    sidebarOpen: boolean;
    onToggleSidebar: () => void;
  };
  repository: {
    name: string;
    isRemote: boolean;
    isPrivate?: boolean;
    pickerOpen: boolean;
    onOpenPicker: () => void;
  };
  activity: {
    busy: boolean;
  };
  search: {
    disabled: boolean;
    onOpen: () => void;
  };
  account: {
    menuRef: RefObject<HTMLDivElement | null>;
    open: boolean;
    onToggle: () => void;
    onHelp: () => void;
    onSettings: () => void;
    onLogout: () => void;
    hasGitHubToken: boolean;
    login: string | null;
    avatarUrl: string | null;
    logoutDisabled: boolean;
    logoutLabel: string;
  };
}

export function AppHeader({ navigation, repository, activity, search, account }: AppHeaderProps) {
  const { sidebarOpen, onToggleSidebar } = navigation;
  const { name, isRemote, isPrivate, pickerOpen, onOpenPicker } = repository;
  const { busy } = activity;
  const { menuRef, open, onToggle, onHelp, onSettings, onLogout, hasGitHubToken, login, avatarUrl, logoutDisabled, logoutLabel } = account;

  return (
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
                    disabled={saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0 || githubConnectionOpen}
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
                          <button type="button" role="menuitem" className="account-menu-logout" aria-label={logoutInProgress ? 'Вихід…' : 'Вийти з акаунта'} disabled={logoutInProgress || saveState === 'loading' || saveState === 'saving' || workingTreeCommitting || remoteChecking || remoteOpen.loadingPaths.size > 0 || githubConnectionOpen || Object.values(binaryUiState).some(state => state.saveState === 'saving')} onClick={() => { setAccountMenuOpen(false); void logout(); }}><LogOut size={16} />Вийти з акаунта</button>
                        </>}
                      </div>}
                    </div>
                  </div>
                </header>
  );
}
