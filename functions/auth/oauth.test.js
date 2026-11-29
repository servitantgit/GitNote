import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as startOAuth } from './login.js';
import { onRequestGet as finishOAuth } from './callback.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GitHub Pages OAuth handlers', () => {
  it('starts OAuth with a random state cookie and a separate GitNotes callback', async () => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('state-123');
    const response = await startOAuth({
      request: new Request('https://gitnotes.pages.dev/auth/login'),
      env: { GITHUB_CLIENT_ID: 'client-id' },
    });

    const location = new URL(response.headers.get('Location')!);
    expect(response.status).toBe(302);
    expect(location.origin + location.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('client-id');
    expect(location.searchParams.get('redirect_uri')).toBe('https://gitnotes.pages.dev/auth/callback');
    expect(location.searchParams.get('scope')).toBe('repo');
    expect(location.searchParams.get('state')).toBe('state-123');
    expect(response.headers.get('Set-Cookie')).toContain('HttpOnly');
    expect(response.headers.get('Set-Cookie')).toContain('Secure');
    expect(response.headers.get('Set-Cookie')).toContain('SameSite=Lax');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('refuses to start when the OAuth app is not configured', async () => {
    const response = await startOAuth({
      request: new Request('https://gitnotes.pages.dev/auth/login'),
      env: {},
    });
    expect(response.status).toBe(500);
  });

  it('rejects a callback with a missing or mismatched CSRF state without contacting GitHub', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const response = await finishOAuth({
      request: new Request('https://gitnotes.pages.dev/auth/callback?code=one-time&state=wrong', {
        headers: { Cookie: '__Host-gitnotes_oauth_state=expected' },
      }),
      env: { GITHUB_CLIENT_ID: 'client-id', GITHUB_CLIENT_SECRET: 'secret' },
    });
    expect(response.status).toBe(400);
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('exchanges the code server-side and returns the token only in the URL fragment', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'gho-secret-token' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetcher);
    const response = await finishOAuth({
      request: new Request('https://gitnotes.pages.dev/auth/callback?code=one-time&state=state-123', {
        headers: { Cookie: '__Host-gitnotes_oauth_state=state-123' },
      }),
      env: { GITHUB_CLIENT_ID: 'client-id', GITHUB_CLIENT_SECRET: 'client-secret' },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/#gh_token=gho-secret-token');
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://github.com/login/oauth/access_token');
    expect(JSON.parse(init.body as string)).toMatchObject({
      client_id: 'client-id',
      client_secret: 'client-secret',
      code: 'one-time',
      redirect_uri: 'https://gitnotes.pages.dev/auth/callback',
    });
  });

  it('does not expose the access token when GitHub rejects the exchange', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'bad_verification_code' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })));
    const response = await finishOAuth({
      request: new Request('https://gitnotes.pages.dev/auth/callback?code=one-time&state=state-123', {
        headers: { Cookie: '__Host-gitnotes_oauth_state=state-123' },
      }),
      env: { GITHUB_CLIENT_ID: 'client-id', GITHUB_CLIENT_SECRET: 'client-secret' },
    });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('gho-');
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });
});
