/**
 * Git blob identity of text content: SHA-1 of `blob <byte-length>\0<bytes>`
 * over the UTF-8 encoding, exactly how the content is uploaded on commit.
 * Lets the app prove a dirty note's content already equals its committed
 * baseline (baseSha) without downloading the blob.
 */
export async function gitBlobSha(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const payload = new Uint8Array(header.byteLength + bytes.byteLength);
  payload.set(header, 0);
  payload.set(bytes, header.byteLength);
  const digest = await crypto.subtle.digest('SHA-1', payload);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
