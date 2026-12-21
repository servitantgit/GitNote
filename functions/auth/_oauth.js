// Shared OAuth helpers for Pages Functions (A-12).
export const STATE_COOKIE = '__Host-gitnotes_oauth_state';
export const VERIFIER_COOKIE = '__Host-gitnotes_oauth_verifier';
export const BINDING_COOKIE = '__Host-gitnotes_handoff_binding';
export const HANDOFF_FORMAT_VERSION = 1;
export const HANDOFF_TTL_MS = 120_000;
const COOKIE_MAX_AGE = 600;

export function base64UrlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function base64UrlDecode(value) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/')
    + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export function randomToken(byteLength = 32) {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function sha256Base64Url(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return base64UrlEncode(new Uint8Array(digest));
}

export function cookieHeader(name, value, maxAge = COOKIE_MAX_AGE) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function clearCookieHeader(name) {
  return cookieHeader(name, '', 0);
}

export function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

/** Constant-time comparison for equal-length strings; length itself is not secret. */
export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function textResponse(message, status, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  if (extraHeaders instanceof Headers) {
    for (const [name, value] of extraHeaders) headers.append(name, value);
  } else {
    for (const [name, value] of Object.entries(extraHeaders)) headers.append(name, value);
  }
  return new Response(message, { status, headers });
}

/** Strictly decode the 32-byte base64 encryption key; fail closed otherwise. */
export function decodeEncryptionKey(env) {
  const raw = env?.OAUTH_HANDOFF_ENCRYPTION_KEY;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const binary = atob(raw);
    if (binary.length !== 32) return null;
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function importAesKey(keyBytes) {
  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Keyed digest of the browser-binding cookie (HKDF-derived HMAC key). */
export async function browserBindingDigest(keyBytes, cookieValue) {
  const baseKey = await crypto.subtle.importKey('raw', keyBytes, 'HKDF', false, ['deriveKey']);
  const hmacKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF', hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: new TextEncoder().encode('gitnotes-handoff-browser-binding-v1'),
    },
    baseKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(cookieValue));
  return base64UrlEncode(new Uint8Array(signature));
}

function aad(handleHash, expiresAt) {
  return new TextEncoder().encode(
    `gitnotes-handoff.${HANDOFF_FORMAT_VERSION}.${handleHash}.${expiresAt}`,
  );
}

export async function encryptHandoffPayload(keyBytes, handleHash, payload) {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad(handleHash, payload.exp) },
    await importAesKey(keyBytes),
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return {
    ciphertext: base64UrlEncode(new Uint8Array(ciphertext)),
    nonce: base64UrlEncode(nonce),
  };
}

export async function decryptHandoffPayload(keyBytes, handleHash, record) {
  const plaintext = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64UrlDecode(record.nonce),
      additionalData: aad(handleHash, record.expires_at),
    },
    await importAesKey(keyBytes),
    base64UrlDecode(record.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}
