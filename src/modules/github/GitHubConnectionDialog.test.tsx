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
