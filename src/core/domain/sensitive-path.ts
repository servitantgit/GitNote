/**
 * Path-based classification of files that look like secrets. Deliberately a
 * closed name list, not content scanning: `credentials.json` with a real key
 * inside is not caught, and the UI must not claim otherwise.
 */
export type SensitivePathReason = 'env' | 'credential-config' | 'secret-material' | 'git-internal';

const SAFE_ENV_SUFFIXES = new Set(['example', 'sample', 'template', 'dist']);
const CREDENTIAL_CONFIG_NAMES = new Set(['.npmrc', '.netrc', '.envrc', '.pypirc', '.git-credentials']);
const SECRET_EXTENSIONS = new Set(['pem', 'key', 'p12', 'pfx', 'ppk', 'jks', 'keystore', 'kdbx']);
const SECRET_BASENAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);

export function classifySensitiveWorkspacePath(path: string): SensitivePathReason | null {
  const segments = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segments.length === 0) return null;
  if (segments.some(segment => segment.toLowerCase() === '.git')) return 'git-internal';
  const base = segments[segments.length - 1].toLowerCase();

  if (base === '.env') return 'env';
  if (base.startsWith('.env.')) {
    return SAFE_ENV_SUFFIXES.has(base.slice('.env.'.length)) ? null : 'env';
  }
  if (base.endsWith('.env')) {
    return SAFE_ENV_SUFFIXES.has(base.slice(0, -'.env'.length)) ? null : 'env';
  }
  if (CREDENTIAL_CONFIG_NAMES.has(base)) return 'credential-config';
  if (SECRET_BASENAMES.has(base)) return 'secret-material';
  const extension = base.includes('.') ? base.split('.').pop()! : '';
  if (SECRET_EXTENSIONS.has(extension)) return 'secret-material';
  return null;
}

export interface SensitiveWorkspacePath {
  path: string;
  reason: SensitivePathReason;
}

export function findSensitiveWorkspacePaths(paths: readonly string[]): SensitiveWorkspacePath[] {
  return paths.flatMap(path => {
    const reason = classifySensitiveWorkspacePath(path);
    return reason ? [{ path, reason }] : [];
  });
}

/** Reasons that may be imported after explicit confirmation. */
export function isConfirmableSensitiveReason(reason: SensitivePathReason): boolean {
  return reason === 'env' || reason === 'credential-config';
}
