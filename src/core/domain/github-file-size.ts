/**
 * GitHub's regular-repository file-size rules for the Git Data API path
 * GitNotes commits through: files larger than 50 MiB warn, files larger
 * than 100 MiB are blocked. The 25 MiB browser-upload limit does not apply
 * because GitNotes never uses GitHub's web upload UI.
 */
export const GITHUB_FILE_SIZE_WARNING_BYTES = 50 * 1024 * 1024;
export const GITHUB_FILE_SIZE_MAX_BYTES = 100 * 1024 * 1024;

export interface GitHubFileSizeCandidate {
  path: string;
  size: number;
}

export type GitHubFileSizeClass = 'ok' | 'warning' | 'blocked';

export function classifyGitHubFileSize(size: number): GitHubFileSizeClass {
  if (size > GITHUB_FILE_SIZE_MAX_BYTES) return 'blocked';
  if (size > GITHUB_FILE_SIZE_WARNING_BYTES) return 'warning';
  return 'ok';
}

export function partitionGitHubFileSizes<T extends GitHubFileSizeCandidate>(
  candidates: readonly T[],
): { warning: T[]; blocked: T[] } {
  const warning: T[] = [];
  const blocked: T[] = [];
  for (const candidate of candidates) {
    const sizeClass = classifyGitHubFileSize(candidate.size);
    if (sizeClass === 'blocked') blocked.push(candidate);
    else if (sizeClass === 'warning') warning.push(candidate);
  }
  return { warning, blocked };
}

/** Human size plus exact bytes, so 50 MiB + 1 byte never reads as plain 50 MiB. */
export function formatGitHubFileSize(size: number): string {
  const mib = size / (1024 * 1024);
  const rounded = mib >= 10 ? mib.toFixed(1) : mib.toFixed(2);
  return `${rounded} MiB (${size.toLocaleString('uk-UA')} байт)`;
}

export function githubFileSizeLines(candidates: readonly GitHubFileSizeCandidate[]): string[] {
  return candidates.map(candidate => `• ${candidate.path} — ${formatGitHubFileSize(candidate.size)}`);
}

export function githubBlockedFileSizeMessage(
  candidates: readonly GitHubFileSizeCandidate[],
): string {
  return [
    `Ці файли перевищують ліміт GitHub 100 MiB (${GITHUB_FILE_SIZE_MAX_BYTES.toLocaleString('uk-UA')} байт), тому зберегти їх на GitHub не вийде. Коміт не створено:`,
    ...githubFileSizeLines(candidates),
    'Зменште або видаліть ці файли перед збереженням на GitHub. Локальні зміни в цьому браузері не втрачено.',
  ].join('\n');
}
