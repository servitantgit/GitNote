import { describe, expect, it } from 'vitest';
import {
  classifyGitHubFileSize,
  formatGitHubFileSize,
  GITHUB_FILE_SIZE_MAX_BYTES,
  GITHUB_FILE_SIZE_WARNING_BYTES,
  githubBlockedFileSizeMessage,
  partitionGitHubFileSizes,
} from './github-file-size';

describe('GitHub file size limits', () => {
  it('warns only above 50 MiB and blocks only above 100 MiB', () => {
    expect(classifyGitHubFileSize(GITHUB_FILE_SIZE_WARNING_BYTES)).toBe('ok');
    expect(classifyGitHubFileSize(GITHUB_FILE_SIZE_WARNING_BYTES + 1)).toBe('warning');
    expect(classifyGitHubFileSize(GITHUB_FILE_SIZE_MAX_BYTES)).toBe('warning');
    expect(classifyGitHubFileSize(GITHUB_FILE_SIZE_MAX_BYTES + 1)).toBe('blocked');
  });

  it('partitions candidates and names exact sizes', () => {
    const { warning, blocked } = partitionGitHubFileSizes([
      { path: 'small.pdf', size: 10 },
      { path: 'large.pdf', size: GITHUB_FILE_SIZE_WARNING_BYTES + 1 },
      { path: 'huge.pdf', size: GITHUB_FILE_SIZE_MAX_BYTES + 1 },
    ]);
    expect(warning.map(item => item.path)).toEqual(['large.pdf']);
    expect(blocked.map(item => item.path)).toEqual(['huge.pdf']);
    expect(formatGitHubFileSize(GITHUB_FILE_SIZE_WARNING_BYTES + 1)).toContain('52');
    expect(githubBlockedFileSizeMessage(blocked)).toContain('huge.pdf');
    expect(githubBlockedFileSizeMessage(blocked)).toContain('100 MiB');
  });
});
