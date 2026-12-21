import {
  BINDING_COOKIE, STATE_COOKIE, VERIFIER_COOKIE,
  cookieHeader, randomToken, sha256Base64Url, textResponse,
} from './_oauth.js';

const OAUTH_SCOPE = 'repo';

export async function onRequestGet({ request, env }) {
  if (!env.GITHUB_CLIENT_ID) {
    return textResponse('GitHub sign-in is not configured on this deployment.', 500);
  }

  const url = new URL(request.url);
  const state = randomToken();
  const verifier = randomToken(32);
  const binding = randomToken();
  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  authorizeUrl.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
  authorizeUrl.searchParams.set('scope', OAUTH_SCOPE);
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('code_challenge', await sha256Base64Url(verifier));
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');

  const headers = new Headers({
    Location: authorizeUrl.toString(),
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  headers.append('Set-Cookie', cookieHeader(STATE_COOKIE, state));
  headers.append('Set-Cookie', cookieHeader(VERIFIER_COOKIE, verifier));
  headers.append('Set-Cookie', cookieHeader(BINDING_COOKIE, binding));
  return new Response(null, { status: 302, headers });
}
