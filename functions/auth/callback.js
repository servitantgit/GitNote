import {
  BINDING_COOKIE, HANDOFF_FORMAT_VERSION, HANDOFF_TTL_MS,
  STATE_COOKIE, VERIFIER_COOKIE, browserBindingDigest, clearCookieHeader,
  constantTimeEqual, decodeEncryptionKey, encryptHandoffPayload,
  randomToken, readCookie, sha256Base64Url, textResponse,
} from './_oauth.js';

function terminalError(message, status) {
  const headers = new Headers();
  headers.append('Set-Cookie', clearCookieHeader(STATE_COOKIE));
  headers.append('Set-Cookie', clearCookieHeader(VERIFIER_COOKIE));
  headers.append('Set-Cookie', clearCookieHeader(BINDING_COOKIE));
  return textResponse(message, status, headers);
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (oauthError) return terminalError('GitHub authorization was cancelled or rejected.', 400);
  if (!code || !returnedState) {
    return terminalError('GitHub did not return the required authorization data.', 400);
  }

  const expectedState = readCookie(request, STATE_COOKIE);
  const verifier = readCookie(request, VERIFIER_COOKIE);
  const binding = readCookie(request, BINDING_COOKIE);
  if (!expectedState || !constantTimeEqual(expectedState, returnedState) || !verifier || !binding) {
    return terminalError('The sign-in request could not be verified. Start again from GitNotes.', 400);
  }

  const keyBytes = decodeEncryptionKey(env);
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.OAUTH_HANDOFF_DB || !keyBytes) {
    return terminalError('GitHub sign-in is not configured on this deployment.', 500);
  }

  let tokenResponse;
  try {
    tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${url.origin}/auth/callback`,
        code_verifier: verifier,
      }),
    });
  } catch {
    return terminalError('Could not contact GitHub to complete sign-in.', 502);
  }
  if (!tokenResponse.ok) return terminalError('GitHub could not complete the token exchange.', 502);

  let tokenData;
  try {
    tokenData = await tokenResponse.json();
  } catch {
    return terminalError('GitHub returned an invalid token response.', 502);
  }
  if (tokenData.error || typeof tokenData.access_token !== 'string' || !tokenData.access_token) {
    return terminalError('GitHub rejected the authorization code. Start sign-in again.', 400);
  }

  // Persist the encrypted handoff before redirecting; fail closed on any
  // D1 error without ever putting the access token in a URL.
  const handle = randomToken(32);
  const handleHash = await sha256Base64Url(handle);
  const issuedAt = Date.now();
  const expiresAt = issuedAt + HANDOFF_TTL_MS;
  try {
    const { ciphertext, nonce } = await encryptHandoffPayload(keyBytes, handleHash, {
      v: HANDOFF_FORMAT_VERSION, token: tokenData.access_token, iat: issuedAt, exp: expiresAt,
    });
    await env.OAUTH_HANDOFF_DB.prepare(
      'DELETE FROM oauth_handoffs WHERE expires_at <= ?',
    ).bind(issuedAt).run();
    await env.OAUTH_HANDOFF_DB.prepare(
      `INSERT INTO oauth_handoffs
        (handle_hash, browser_binding_hash, ciphertext, nonce, issued_at, expires_at, format_version)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      handleHash,
      await browserBindingDigest(keyBytes, binding),
      ciphertext, nonce, issuedAt, expiresAt, HANDOFF_FORMAT_VERSION,
    ).run();
  } catch {
    return terminalError('Could not complete sign-in. Start again from GitNotes.', 502);
  }

  const headers = new Headers({
    Location: `/#gh_handoff=${encodeURIComponent(handle)}`,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  headers.append('Set-Cookie', clearCookieHeader(STATE_COOKIE));
  headers.append('Set-Cookie', clearCookieHeader(VERIFIER_COOKIE));
  return new Response(null, { status: 302, headers });
}
