import type { RefObject } from 'react';
import { BrandMark } from '../shared/BrandMark';
import { unpublishedChangesCompactLabel, unpublishedChangesLabel } from '../modules/workspace/publish-language';
import { CircleHelp, GitBranch, LockKeyhole, LockKeyholeOpen, LogOut, PanelLeftClose, PanelLeftOpen, Search, Settings, UserRound } from 'lucide-react';

interface AppHeaderProps {
  navigation: {
    sidebarOpen: boolean;
    onToggleSidebar: () => void;
  };
  repository: {
    name: string;
    owner?: string;
    branch?: string;
    isRemote: boolean;
    isPrivate?: boolean;
    canPush?: boolean;
    archived?: boolean;
    pickerOpen: boolean;
    onOpenPicker: () => void;
  };
  activity: {
    busy: boolean;
    saveState?: 'loading' | 'saved' | 'pending' | 'saving' | 'error';
    unpublishedCount?: number;
    onOpenWorkingTree?: () => void;
    searchWarmup?: { completed: number; total: number } | null;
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
    onLogout: (mode: 'github' | 'all') => void;
    hasGitHubToken: boolean;
    login: string | null;
    avatarUrl: string | null;
    logoutDisabled: boolean;
    logoutLabel: string;
  };
}

export function AppHeader({ navigation, repository, activity, search, account }: AppHeaderProps) {
  const { sidebarOpen, onToggleSidebar } = navigation;
  const { name, owner, branch, isRemote, isPrivate, canPush, archived, pickerOpen, onOpenPicker } = repository;
  const identity = isRemote && owner
    ? [
      `${owner}/${name}`,
      branch,
      isPrivate === true ? 'Приватний' : isPrivate === false ? 'Публічний' : null,
      canPush === false ? (archived ? 'Архів · лише читання' : 'Лише читання') : null,
    ].filter(Boolean).join(' · ')
    : name;
  const { busy, saveState, unpublishedCount = 0, onOpenWorkingTree, searchWarmup } = activity;
  const { menuRef, open, onToggle, onHelp, onSettings, onLogout, hasGitHubToken, login, avatarUrl, logoutDisabled, logoutLabel } = account;

  return (
    <header className="topbar">
                  <button className="icon-button mobile-toggle" aria-label="Перемкнути навігацію" title={sidebarOpen ? 'Згорнути бічну панель' : 'Розгорнути бічну панель'} onClick={onToggleSidebar}>{sidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}</button>
                  <BrandMark className="brand-mark" /><strong className="brand-name">GitNotes</strong>
                  <button
                    type="button"
                    className="repo-indicator repo-picker-trigger"
                    data-testid="active-repository-label"
                    aria-label="Активний репозиторій"
                    title={isRemote ? `${identity}. Обрати репозиторій` : 'Обрати репозиторій'}
                    onClick={() => onOpenPicker()}
                    disabled={busy || pickerOpen}
                  >
                    <GitBranch size={15} />
                    <span>{identity}</span>
                    {isRemote && isPrivate === true && <span className="repository-visibility-private" role="img" aria-label="Приватний репозиторій" title="Приватний репозиторій. Нотатки доступні лише користувачам із доступом."><LockKeyhole size={15} /></span>}
                    {isRemote && isPrivate === false && <span className="repository-visibility-public" role="img" aria-label="Публічний репозиторій" title="Репозиторій відкритий. Нотатки з цього репозиторію видні всім."><LockKeyholeOpen size={15} /></span>}
                  </button>
                  {/* Fixed-width slots: the status text and the unpublished badge
                      appear/change while a note is unsaved, and the header must
                      not jump around them. */}
                  <span className="save-status" role="status" data-testid="save-status" data-state={saveState ?? 'loading'}
                    title={saveState === 'saving' ? 'Зберігається…' : saveState === 'pending' ? 'Є незбережені зміни' : saveState === 'error' ? 'Помилка збереження' : saveState === 'saved' ? 'Збережено' : 'Завантаження…'}>
                    {saveState === 'saving' ? 'Зберігається…' : saveState === 'pending' ? 'Є незбережені зміни' : saveState === 'error' ? 'Помилка збереження' : saveState === 'saved' ? 'Збережено' : 'Завантаження…'}
                  </span>
                  {repository.isRemote && onOpenWorkingTree && (
                    <span className="unpublished-badge-slot">
                      {unpublishedCount > 0 && (
                        <button type="button" className="unpublished-badge" data-testid="unpublished-badge"
                          aria-label={unpublishedChangesLabel(unpublishedCount)}
                          title="Ці зміни ще не на GitHub. Натисніть, щоб переглянути й зберегти на GitHub."
                          onClick={onOpenWorkingTree}>
                          <span className="unpublished-badge-full">{unpublishedChangesLabel(unpublishedCount)}</span>
                          <span className="unpublished-badge-compact" aria-hidden="true">{unpublishedChangesCompactLabel(unpublishedCount)}</span>
                        </button>
                      )}
                    </span>
                  )}
                  {searchWarmup && (
                    <span className="save-status search-warmup-status" role="status" data-testid="search-warmup-status"
                      title="Пошуковий індекс готується у фоні. Можна працювати далі.">
                      Індекс пошуку: {searchWarmup.completed}/{searchWarmup.total}
                    </span>
                  )}
                  <div className="top-actions">
                    <button className="icon-button" aria-label="Пошук у робочому просторі" title="Пошук у поточному робочому просторі" onClick={() => search.onOpen()} disabled={search.disabled}><Search size={18} /></button>
                    <div className="account-menu" ref={menuRef}>
                      <button type="button" className="account-menu-trigger" aria-label="Обліковий запис" title="Обліковий запис" aria-haspopup="menu" aria-expanded={open} onClick={() => onToggle()}>
                        {avatarUrl ? <img src={avatarUrl} alt="" /> : <UserRound size={19} />}
                      </button>
                      {open && <div className="account-menu-popover" role="menu" aria-label="Меню облікового запису">
                        <div className="account-menu-identity">
                          {avatarUrl ? <img src={avatarUrl} alt="" /> : <UserRound size={20} />}
                          <div><strong>{login ?? (hasGitHubToken ? 'GitHub' : 'Локальний режим')}</strong><span>{hasGitHubToken ? 'GitHub account' : 'Локальні файли тільки в цьому браузері'}</span></div>
                        </div>
                        <div className="account-menu-divider" />
                        <button type="button" role="menuitem" onClick={() => { onHelp(); }}><CircleHelp size={16} />Довідка</button>
                        <button type="button" role="menuitem" onClick={() => { onSettings(); }}><Settings size={16} />Налаштування</button>
                        {!hasGitHubToken && <>
                          <div className="account-menu-divider" />
                          <a role="menuitem" href="/auth/login"><GitBranch size={16} />Увійти через GitHub</a>
                        </>}
                        {hasGitHubToken && <>
                          <div className="account-menu-divider" />
                          <button type="button" role="menuitem" aria-label={logoutLabel} disabled={logoutDisabled} onClick={() => { onLogout('github') }}><LogOut size={16} />Вийти з GitHub</button>
                          <button type="button" role="menuitem" className="account-menu-logout" disabled={logoutDisabled} onClick={() => { onLogout('all') }}><LogOut size={16} />Вийти й очистити всі дані</button>
                        </>}
                      </div>}
                    </div>
                  </div>
                </header>
  );
}
