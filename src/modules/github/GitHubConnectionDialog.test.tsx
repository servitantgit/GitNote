import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubConnectionDialog } from './GitHubConnectionDialog';

const createPrivateRepository = vi.fn();
const listUserRepositories = vi.fn();

vi.mock('../../infrastructure/github/github-session', () => ({
  readGitHubAccessToken: () => 'token',
}));

vi.mock('../../infrastructure/github/github-client', async importOriginal => {
  const actual = await importOriginal<typeof import('../../infrastructure/github/github-client')>();
  return {
    ...actual,
    GitHubClient: class {
      listUserRepositories = listUserRepositories;
      createPrivateRepository = createPrivateRepository;
    },
  };
});

const repository = {
  id: 9,
  name: 'moi-notatky',
  full_name: 'owner/moi-notatky',
  private: true,
  description: null,
  default_branch: 'main',
  pushed_at: null,
  owner: { login: 'owner' },
};

describe('GitHubConnectionDialog create repository', () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    vi.clearAllMocks();
    listUserRepositories.mockResolvedValue([]);
    createPrivateRepository.mockResolvedValue(repository);
  });

  it('creates a private repository and opens its default branch', async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    render(<GitHubConnectionDialog onConnect={onConnect} onSelectLocal={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Створити новий приватний репозиторій' }));
    fireEvent.change(screen.getByLabelText('Назва нового репозиторію'), { target: { value: 'moi-notatky' } });
    fireEvent.click(screen.getByRole('button', { name: 'Створити й відкрити' }));
    await waitFor(() => expect(createPrivateRepository).toHaveBeenCalledWith('moi-notatky'));
    await waitFor(() => expect(onConnect).toHaveBeenCalledWith({ repository, branch: 'main' }));
    expect(screen.getByText(/Репозиторій буде приватним/)).toBeTruthy();
  });

  it('puts GitHub creation/search/list before the secondary local workspace', async () => {
    listUserRepositories.mockResolvedValue([repository]);
    render(<GitHubConnectionDialog onConnect={vi.fn()} onSelectLocal={vi.fn()} onClose={vi.fn()} />);
    const create = await screen.findByRole('button', { name: 'Створити новий приватний репозиторій' });
    const search = screen.getByRole('searchbox', { name: 'Пошук репозиторіїв' });
    const githubRepository = await screen.findByRole('button', { name: 'Відкрити owner/moi-notatky' });
    const local = screen.getByRole('button', { name: 'Відкрити локальний робочий простір' });
    expect(create.compareDocumentPosition(local) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(search.compareDocumentPosition(local) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(githubRepository.compareDocumentPosition(local) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(local.textContent).toContain('додатково');
  });

  it('shows owner/name, visibility, branch and read-only state for every repository', async () => {
    listUserRepositories.mockResolvedValue([
      { ...repository, permissions: { push: true } },
      {
        ...repository, id: 10, name: 'shared', full_name: 'other/shared', private: false,
        default_branch: 'develop', owner: { login: 'other' }, permissions: { push: false },
      },
      {
        ...repository, id: 11, name: 'old', full_name: 'owner/old', archived: true,
        permissions: { push: true },
      },
    ]);
    render(<GitHubConnectionDialog onConnect={vi.fn()} onSelectLocal={vi.fn()} onClose={vi.fn()} />);
    const own = await screen.findByRole('button', { name: 'Відкрити owner/moi-notatky' });
    expect(own.textContent).toContain('owner/moi-notatky');
    expect(own.textContent).toContain('Приватний');
    expect(own.textContent).toContain('main');
    expect(own.textContent).not.toContain('Лише читання');
    const shared = screen.getByRole('button', { name: 'Відкрити other/shared' });
    expect(shared.textContent).toContain('Публічний');
    expect(shared.textContent).toContain('develop');
    expect(shared.textContent).toContain('Лише читання');
    expect(screen.getByRole('button', { name: 'Відкрити owner/old' }).textContent)
      .toContain('Архів · лише читання');
  });

  it('marks only the repository being opened, not every repository on the same branch', async () => {
    listUserRepositories.mockResolvedValue([
      repository,
      { ...repository, id: 10, name: 'other', full_name: 'owner/other' },
    ]);
    const onConnect = vi.fn(() => new Promise<void>(() => undefined));
    render(<GitHubConnectionDialog onConnect={onConnect} onSelectLocal={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Відкрити owner/other' }));
    expect(screen.getByRole('button', { name: 'Відкрити owner/other' }).textContent).toContain('Відкриття…');
    expect(screen.getByRole('button', { name: 'Відкрити owner/moi-notatky' }).textContent)
      .not.toContain('Відкриття…');
  });

  it('keeps the dialog open with a human error when the name is taken', async () => {
    const { GitHubApiError } = await import('../../infrastructure/github/github-client');
    createPrivateRepository.mockRejectedValue(new GitHubApiError('Validation Failed: name already exists', 422, '/user/repos'));
    render(<GitHubConnectionDialog onConnect={vi.fn()} onSelectLocal={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Створити новий приватний репозиторій' }));
    fireEvent.change(screen.getByLabelText('Назва нового репозиторію'), { target: { value: 'notes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Створити й відкрити' }));
    expect((await screen.findByRole('alert')).textContent).toContain('така назва вже зайнята');
  });
});
