import { describe, expect, it, vi } from 'vitest';
import { resolveGitHubAccountIdentity } from './github-account-identity';

const validUser = {
  id: 123456,
  login: 'current-login',
  name: 'Account owner',
  avatar_url: 'https://avatars.githubusercontent.com/u/123456',
};

describe('resolveGitHubAccountIdentity', () => {
  it('requires a token and does not make an identity request without one', async () => {
    const createClient = vi.fn();
    await expect(resolveGitHubAccountIdentity(null, createClient)).rejects.toThrow('authorization is required');
    await expect(resolveGitHubAccountIdentity('  ', createClient)).rejects.toThrow('authorization is required');
    expect(createClient).not.toHaveBeenCalled();
  });

  it('accepts the immutable positive numeric GitHub user ID', async () => {
    const createClient = vi.fn(() => ({ getAuthenticatedUser: vi.fn().mockResolvedValue(validUser) }));
    await expect(resolveGitHubAccountIdentity('token', createClient)).resolves.toEqual(validUser);
    expect(createClient).toHaveBeenCalledWith('token');
  });

  it.each([
    ['missing ID', { ...validUser, id: undefined }],
    ['string ID', { ...validUser, id: '123456' }],
    ['zero ID', { ...validUser, id: 0 }],
    ['negative ID', { ...validUser, id: -1 }],
    ['unsafe integer ID', { ...validUser, id: Number.MAX_SAFE_INTEGER + 1 }],
    ['missing login', { ...validUser, login: '' }],
  ])('rejects malformed identity: %s', async (_label, user) => {
    await expect(resolveGitHubAccountIdentity('token', () => ({
      getAuthenticatedUser: async () => user,
    }))).rejects.toThrow('invalid account identity');
  });

  it('keeps the same account identity when the GitHub login is renamed', async () => {
    const renamed = { ...validUser, login: 'new-login' };
    const first = await resolveGitHubAccountIdentity('token-a', () => ({
      getAuthenticatedUser: async () => validUser,
    }));
    const second = await resolveGitHubAccountIdentity('token-b', () => ({
      getAuthenticatedUser: async () => renamed,
    }));

    expect(first.id).toBe(second.id);
    expect(first.login).not.toBe(second.login);
  });

  it('fails closed when GitHub identity lookup fails', async () => {
    await expect(resolveGitHubAccountIdentity('expired-token', () => ({
      getAuthenticatedUser: async () => { throw new Error('Bad credentials'); },
    }))).rejects.toThrow('Bad credentials');
  });
});
