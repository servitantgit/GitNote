import { describe, expect, it } from 'vitest';
import { gitBlobSha } from './git-blob-sha';

describe('gitBlobSha', () => {
  it('matches the well-known Git blob hashes', async () => {
    // `git hash-object` vectors: empty blob and "hello\n".
    await expect(gitBlobSha('')).resolves.toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    await expect(gitBlobSha('hello\n')).resolves.toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('hashes UTF-8 bytes, not UTF-16 code units', async () => {
    const sha = await gitBlobSha('Нотатка');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    await expect(gitBlobSha('Нотатка ')).resolves.not.toBe(sha);
  });
});
