/**
 * Builds a browser preview document for untrusted HTML.
 *
 * The iframe is sandboxed without allow-same-origin. Its scripts therefore run in
 * an opaque origin and cannot read the GitNote document, storage or parent DOM.
 * Network resources are permitted for interactive pages; relative URLs are sent
 * to a deliberately non-GitNote base host instead of the application origin.
 * A narrow message bridge lets the host request printing without reading the frame.
 */
const CSP = [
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
].join('; ')

export function createHtmlPreviewDocument(html: string): string {
  const policy = CSP.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  const printBridge = '<script>window.addEventListener("message", event => { if (event.source === window.parent && event.data === "gitnote:print") window.print(); });</script>'
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><base href="https://invalid.invalid/">${printBridge}${html}`
}
