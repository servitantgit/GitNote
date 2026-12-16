/**
 * Builds a sandboxed preview document for untrusted HTML.
 *
 * Safe mode is the default: only the host-owned print bridge receives a
 * per-document nonce; document scripts and all external requests are blocked.
 * Active-content mode is opt-in and permits scripts/resources, while the iframe
 * remains sandboxed with an opaque origin and cannot access the GitNotes parent.
 */
const ACTIVE_CONTENT_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' http: https:",
  "style-src 'unsafe-inline' http: https:",
  "img-src data: blob: http: https:",
  "font-src data: blob: http: https:",
  "connect-src http: https:",
  "media-src data: blob: http: https:",
  "form-action http: https:",
  "base-uri https://invalid.invalid",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
].join('; ');

function createPreviewNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export function createHtmlPreviewDocument(html: string, allowActiveContent = false): string {
  const nonce = createPreviewNonce();
  const safePolicy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data: blob:",
    "connect-src 'none'",
    "media-src data: blob:",
    "form-action 'none'",
    "base-uri https://invalid.invalid",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
  ].join('; ');
  const policy = (allowActiveContent ? ACTIVE_CONTENT_CSP : safePolicy)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;');
  const printBridge = `<script nonce="${nonce}">window.addEventListener("message", event => { if (event.source === window.parent && event.data === "gitnote:print") window.print(); });</script>`;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><base href="https://invalid.invalid/">${printBridge}${html}`;
}
