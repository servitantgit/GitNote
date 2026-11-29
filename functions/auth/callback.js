const STATE_COOKIE = '__Host-gitnotes_oauth_state';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (oauthError) return errorResponse('GitHub authorization was cancelled or rejected.', 400);
  if (!code || !returnedState) return errorResponse('GitHub did not return the required authorization data.', 400);

  const expectedState = readCookie(request, STATE_COOKIE);
  if (!expectedState || expectedState !== returnedState) {
    return errorResponse('The sign-in request could not be verified. Start again from GitNotes.', 400);
  }

  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return errorResponse('GitHub sign-in is not configured on this deployment.', 500);
  }

  const redirectUri = `${url.origin}/auth/callback`;
  let tokenResponse;
  try {
    tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: redirectUri,
      }),
    });
  } catch {
    return errorResponse('Could not contact GitHub to complete sign-in.', 502);
  }

  if (!tokenResponse.ok) return errorResponse('GitHub could not complete the token exchange.', 502);

  let tokenData;
  try {
    tokenData = await tokenResponse.json();
  } catch {
    return errorResponse('GitHub returned an invalid token response.', 502);
  }
  if (tokenData.error || typeof tokenData.access_token !== 'string' || !tokenData.access_token) {
    return errorResponse('GitHub rejected the authorization code. Start sign-in again.', 400);
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: `/#gh_token=${encodeURIComponent(tokenData.access_token)}`,
      'Set-Cookie': clearStateCookie(),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

function clearStateCookie() {
  return `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function errorResponse(message, status) {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Set-Cookie': clearStateCookie(),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
