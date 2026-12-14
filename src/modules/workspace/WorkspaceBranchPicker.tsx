import { useEffect, useRef, useState } from 'react';
import { ChevronDown, GitBranch } from 'lucide-react';
import { GitHubClient, type GitHubBranch } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';

interface Props {
  owner: string;
  repository: string;
  currentBranch: string;
  onSelectBranch: (branch: string) => Promise<void>;
  disabled?: boolean;
}

export function WorkspaceBranchPicker({ owner, repository, currentBranch, onSelectBranch, disabled = false }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
    };
  }, [open]);

  const toggle = () => {
    if (disabled || loading || switching) return;
    const next = !open;
    setOpen(next);
    if (!next || loaded) return;
    const token = readGitHubAccessToken();
    if (!token) {
      setError('Авторизація GitHub відсутня.');
      return;
    }
    setLoading(true);
    setError(null);
    void new GitHubClient(token, owner, repository).listRepositoryBranches()
      .then(items => { setBranches(items); setLoaded(true); })
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити гілки репозиторію.'))
      .finally(() => setLoading(false));
  };

  const selectBranch = async (branch: string) => {
    if (branch === currentBranch || switching) { setOpen(false); return; }
    setSwitching(true);
    setError(null);
    try {
      await onSelectBranch(branch);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося переключити гілку.');
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className="workspace-branch-picker" ref={rootRef}>
      <button type="button" className="workspace-branch-trigger" aria-label={`Поточна гілка: ${currentBranch}`} aria-haspopup="menu" aria-expanded={open} title="Переключити гілку" onClick={toggle} disabled={disabled || switching}>
        <GitBranch size={13} /><span>{currentBranch}</span><ChevronDown size={12} />
      </button>
      {open && <div className="workspace-branch-menu" role="menu" aria-label="Гілки репозиторію">
        {loading ? <span className="workspace-branch-message" role="status">Завантаження гілок…</span> : (
          <>
            {branches.map(branch => <button key={branch.name} type="button" role="menuitemradio" aria-checked={branch.name === currentBranch} className={branch.name === currentBranch ? 'selected' : ''} disabled={switching} onClick={() => void selectBranch(branch.name)}>{branch.name}</button>)}
            {!branches.length && !error && <span className="workspace-branch-message">Гілок не знайдено.</span>}
          </>
        )}
        {switching && <span className="workspace-branch-message" role="status">Переключення…</span>}
        {error && <span className="workspace-branch-error" role="alert">{error}</span>}
      </div>}
    </div>
  );
}
