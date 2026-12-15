import { describe, expect, it } from 'vitest';
import { createHtmlPreviewDocument } from './html-preview';

describe('sandboxed HTML preview document', () => {
  it('blocks untrusted scripts and network egress by default while retaining the host print bridge', () => {
    const source = '<html><body><p>Preview</p><script>window.untrustedCodeRan = true;</script></body></html>';
    const result = createHtmlPreviewDocument(source);
    const nonce = result.match(/<script nonce="([^"]+)">/)?.[1];

    expect(result.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(result).toContain("default-src 'none'");
    expect(result).toContain("connect-src 'none'");
    expect(result).toContain("img-src data: blob:");
    expect(result).toContain("form-action 'none'");
    expect(result).toContain('base-uri https://invalid.invalid');
    expect(result).toContain('<base href="https://invalid.invalid/">');
    expect(nonce).toBeTruthy();
    expect(result).toContain(`script-src 'nonce-${nonce}'`);
    expect(result).toContain('event.data === "gitnote:print"');
    expect(result.endsWith(source)).toBe(true);
  });

  it('allows scripts and external resources only when active content is explicitly enabled', () => {
    const result = createHtmlPreviewDocument('', true);

    expect(result).toContain("script-src 'unsafe-inline' http: https:");
    expect(result).toContain("connect-src http: https:");
    expect(result).toContain("img-src data: blob: http: https:");
    expect(result).toContain("form-action http: https:");
    expect(result).toContain("object-src 'none'");
    expect(result).toContain("frame-src 'none'");
    expect(result).toContain("worker-src 'none'");
    expect(result).toContain('event.data === "gitnote:print"');
  });
});
