import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
import { readFileSync } from 'node:fs';
import { onRequestGet as startOAuth } from './login.js';
import { onRequestGet as finishOAuth } from './callback.js';
import { onRequestPost as redeemHandoff } from './handoff.js';

const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
const MIGRATION = readFileSync('migrations/0001_oauth_handoffs.sql', 'utf8');

/** Minimal D1 adapter over real SQLite: statements execute atomically. */
function createTestD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION);
  return {
    db,
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async run() { db.prepare(sql).run(...params); return { success: true }; },
        async first() { return db.prepare(sql).get(...params) ?? null; },
      };
    },
  };
}

function envWith(db) {
  return {
    GITHUB_CLIENT_ID: 'client-id',
    GITHUB_CLIENT_SECRET: 'client-secret',
    OAUTH_HANDOFF_DB: db,
    OAUTH_HANDOFF_ENCRYPTION_KEY: ENCRYPTION_KEY,
  };
}

function cookieValue(response, name) {
  const cookies = response.headers.getSetCookie?.() ?? [response.headers.get('Set-Cookie')];
  for (const cookie of cookies) {
    const match = cookie?.match(new RegExp(`^${name}=([^;]*)`));
    if (match) return match[1];
  }
  return null;
}

async function loginCookies(env) {
  const response = await startOAuth({
    request: new Request('https://gitnotes.pages.dev/auth/login'),
    env,
  });
  return {
    response,
    state: cookieValue(response, '__Host-gitnotes_oauth_state'),
    verifier: cookieValue(response, '__Host-gitnotes_oauth_verifier'),
    binding: cookieValue(response, '__Host-gitnotes_handoff_binding'),
  };
}

function callbackRequest({ state, verifier, binding }) {
  return new Request(`https://gitnotes.pages.dev/auth/callback?code=one-time&state=${state}`, {
    headers: {
      Cookie: [
        `__Host-gitnotes_oauth_state=${state}`,
        `__Host-gitnotes_oauth_verifier=${verifier}`,
        `__Host-gitnotes_handoff_binding=${binding}`,
      ].join('; '),
    },
  });
}

function stubGitHubToken(token = 'gho-test-token') {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: token }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

async function createHandoff() {
  const db = createTestD1();
  const env = envWith(db);
  const cookies = await loginCookies(env);
  const fetcher = stubGitHubToken();
  const response = await finishOAuth({ request: callbackRequest(cookies), env });
  const location = response.headers.get('Location');
  const handle = new URLSearchParams(location.split('#')[1]).get('gh_handoff');
  return { db, env, cookies, fetcher, response, handle };
}

function redeemRequest(handle, binding, origin = 'https://gitnotes.pages.dev') {
  return new Request('https://gitnotes.pages.dev/auth/handoff', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(binding ? { Cookie: `__Host-gitnotes_handoff_binding=${binding}` } : {}),
    },
    body: JSON.stringify({ handle }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GitHub Pages OAuth handlers', () => {
  it('starts OAuth with PKCE S256 and __Host- state/verifier/binding cookies', async () => {
    const { response, state, verifier, binding } = await loginCookies(envWith(createTestD1()));
    const location = new URL(response.headers.get('Location'));
    expect(response.status).toBe(302);
    expect(location.searchParams.get('scope')).toBe('repo');
    expect(location.searchParams.get('state')).toBe(state);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.toString()).not.toContain(verifier);
    expect(state).toBeTruthy();
    expect(binding).toBeTruthy();
    for (const cookie of response.headers.getSetCookie()) {
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/');
      expect(cookie).not.toContain('Domain=');
    }
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('refuses to start when the OAuth app is not configured', async () => {
    const response = await startOAuth({
      request: new Request('https://gitnotes.pages.dev/auth/login'),
      env: {},
    });
    expect(response.status).toBe(500);
  });

  it('rejects mismatched state without contacting GitHub', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const db = createTestD1();
    const cookies = await loginCookies(envWith(db));
    const request = callbackRequest(cookies);
    const wrongUrl = new URL(request.url);
    wrongUrl.searchParams.set('state', 'wrong-state-value');
    const response = await finishOAuth({
      request: new Request(wrongUrl, { headers: request.headers }),
      env: envWith(db),
    });
    expect(response.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('exchanges code with PKCE verifier and redirects with an opaque handle only', async () => {
    const { db, cookies, fetcher, response, handle } = await createHandoff();
    expect(response.status).toBe(302);
    expect(handle).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(response.headers.get('Location')).not.toContain('gho-test-token');
    expect(response.headers.get('Location')).not.toContain(cookies.verifier);
    const [, init] = fetcher.mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({
      client_id: 'client-id', code: 'one-time', code_verifier: cookies.verifier,
    });
    const rows = db.db.prepare('SELECT * FROM oauth_handoffs').all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('gho-test-token');
    expect(JSON.stringify(rows)).not.toContain(handle);
    expect(JSON.stringify(rows)).not.toContain(cookies.binding);
  });

  it('redeems exactly once; second redemption fails generically', async () => {
    const { env, cookies, handle } = await createHandoff();
    const first = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ access_token: 'gho-test-token' });
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    const second = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(second.status).toBe(400);
    expect(await second.text()).not.toContain('gho-test-token');
  });

  it('concurrent redemption: exactly one of two parallel requests succeeds', async () => {
    const { env, cookies, handle } = await createHandoff();
    const results = await Promise.all([
      redeemHandoff({ request: redeemRequest(handle, cookies.binding), env }),
      redeemHandoff({ request: redeemRequest(handle, cookies.binding), env }),
    ]);
    const statuses = results.map(result => result.status).sort();
    expect(statuses).toEqual([200, 400]);
  });

  it('wrong binding cookie fails without consuming the legitimate handoff', async () => {
    const { env, cookies, handle } = await createHandoff();
    const wrong = await redeemHandoff({
      request: redeemRequest(handle, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), env,
    });
    expect(wrong.status).toBe(400);
    const right = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(right.status).toBe(200);
  });

  it('copied handle without cookie and cross-origin requests fail', async () => {
    const { env, cookies, handle } = await createHandoff();
    expect((await redeemHandoff({ request: redeemRequest(handle, null), env })).status).toBe(400);
    expect((await redeemHandoff({
      request: redeemRequest(handle, cookies.binding, 'https://evil.example'), env,
    })).status).toBe(403);
    const right = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(right.status).toBe(200);
  });

  it('expired handoff fails and is not redeemable', async () => {
    const { db, env, cookies, handle } = await createHandoff();
    db.db.prepare('UPDATE oauth_handoffs SET expires_at = ?').run(Date.now() - 1);
    const response = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(response.status).toBe(400);
  });

  it('tampered ciphertext fails closed and the record stays consumed', async () => {
    const { db, env, cookies, handle } = await createHandoff();
    db.db.prepare("UPDATE oauth_handoffs SET ciphertext = 'AAAAAAAAAAAAAAAAAAAAAA'").run();
    const first = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(first.status).toBe(400);
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM oauth_handoffs').get().n).toBe(0);
    const second = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(second.status).toBe(400);
  });

  it('fails closed when D1 or encryption key is missing/malformed', async () => {
    const { env, cookies, handle } = await createHandoff();
    const noDb = await redeemHandoff({
      request: redeemRequest(handle, cookies.binding),
      env: { ...env, OAUTH_HANDOFF_DB: undefined },
    });
    expect(noDb.status).toBe(500);
    const badKey = await redeemHandoff({
      request: redeemRequest(handle, cookies.binding),
      env: { ...env, OAUTH_HANDOFF_ENCRYPTION_KEY: 'not-base64!!' },
    });
    expect(badKey.status).toBe(500);
    // Neither failure consumed the record.
    const right = await redeemHandoff({ request: redeemRequest(handle, cookies.binding), env });
    expect(right.status).toBe(200);
  });

  it('does not expose the access token when GitHub rejects the exchange', async () => {
    const db = createTestD1();
    const env = envWith(db);
    const cookies = await loginCookies(env);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: 'bad_verification_code' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )));
    const response = await finishOAuth({ request: callbackRequest(cookies), env });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('gho-');
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM oauth_handoffs').get().n).toBe(0);
  });
});
