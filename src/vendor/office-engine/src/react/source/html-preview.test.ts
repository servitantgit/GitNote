import { describe, expect, it } from 'vitest';
import { createHtmlPreviewDocument } from './html-preview';

describe('sandboxed HTML preview document', () => {
  it('adds a restrictive policy and a non-application base URL before untrusted markup', () => {
    const source = '<html><body><p>Preview</p></body></html>';
    const result = createHtmlPreviewDocument(source);

    expect(result.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(result).toContain("default-src 'none'");
    expect(result).toContain('base-uri https://invalid.invalid');
    expect(result).toContain('<base href="https://invalid.invalid/">');
    expect(result.endsWith(source)).toBe(true);
  });

  it('keeps script execution enabled while denying nested frames and plugins', () => {
    const result = createHtmlPreviewDocument('');

    expect(result).toContain("script-src 'unsafe-inline' http: https:");
    expect(result).toContain("object-src 'none'");
    expect(result).toContain("frame-src 'none'");
    expect(result).toContain("worker-src 'none'");
    expect(result).toContain('event.data === "gitnote:print"');
  });
});
