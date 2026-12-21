import {
  BINDING_COOKIE, HANDOFF_FORMAT_VERSION, browserBindingDigest,
  clearCookieHeader, decodeEncryptionKey, decryptHandoffPayload,
  readCookie, sha256Base64Url, textResponse,
} from './_oauth.js';

const GENERIC_FAILURE = 'The sign-in handoff is invalid or expired. Start again from GitNotes.';

function failure(status = 400) {
  return textResponse(GENERIC_FAILURE, status, {
    'Set-Cookie': clearCookieHeader(BINDING_COOKIE),
  });
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin !== url.origin) return failure(403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) {
    return failure(400);
  }

  const keyBytes = decodeEncryptionKey(env);
  if (!env.OAUTH_HANDOFF_DB || !keyBytes) return failure(500);

  let handle;
  try {
    const text = await request.text();
    if (text.length > 512) return failure();
    handle = JSON.parse(text)?.handle;
  } catch {
    return failure();
  }
  if (typeof handle !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(handle)) return failure();

  const binding = readCookie(request, BINDING_COOKIE);
  if (!binding) return failure();

  // Atomic single-use redemption: one guarded DELETE ... RETURNING both
  // validates and consumes the record. The row is gone before the token is
  // decrypted or returned; any later failure fails closed and the record is
  // never restored or reissued. A wrong binding cookie does not consume it.
  let record;
  try {
    record = await env.OAUTH_HANDOFF_DB.prepare(
      `DELETE FROM oauth_handoffs
       WHERE handle_hash = ?
         AND browser_binding_hash = ?
         AND expires_at > ?
       RETURNING ciphertext, nonce, issued_at, expires_at, format_version`,
    ).bind(
      await sha256Base64Url(handle),
      await browserBindingDigest(keyBytes, binding),
      Date.now(),
    ).first();
  } catch {
    return failure(502);
  }
  if (!record) return failure();
  if (record.format_version !== HANDOFF_FORMAT_VERSION) return failure();

  let payload;
  try {
    payload = await decryptHandoffPayload(
      keyBytes, await sha256Base64Url(handle), record,
    );
  } catch {
    return failure();
  }
  if (payload?.v !== HANDOFF_FORMAT_VERSION
    || typeof payload.token !== 'string' || !payload.token
    || payload.exp !== record.expires_at
    || payload.iat !== record.issued_at
    || payload.exp <= Date.now()) {
    return failure();
  }

  return new Response(JSON.stringify({ access_token: payload.token }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Set-Cookie': clearCookieHeader(BINDING_COOKIE),
    },
  });
}
