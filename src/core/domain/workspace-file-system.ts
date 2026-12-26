export type WorkspaceNodeKind = 'file' | 'folder';

export interface WorkspaceFileNode {
  id: string;
  repositoryId: string;
  path: string;
  parentPath: string;
  name: string;
  kind: WorkspaceNodeKind;
  documentId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceRelocationResult {
  /** Paths of local Markdown documents whose path or content changed. */
  updatedNotePaths: string[];
}

export interface WorkspaceFileSystem {
  list(repositoryId: string, parentPath?: string): Promise<WorkspaceFileNode[]>;
  createDocument(document: import('./document-source').DocumentRecord, path: string): Promise<WorkspaceFileNode>;
  createBinaryDocument(document: import('./document-source').BinaryDocumentRecord, path: string): Promise<WorkspaceFileNode>;
  createBinaryDocument(document: import('./document-source').BinaryDocumentRecord, path: string): Promise<WorkspaceFileNode>;
  createFolder(repositoryId: string, parentPath: string, name: string): Promise<WorkspaceFileNode>;
  registerDocument(repositoryId: string, documentId: string, path: string): Promise<WorkspaceFileNode>;
  rename(repositoryId: string, path: string, name: string): Promise<WorkspaceRelocationResult>;
  move(repositoryId: string, path: string, targetParentPath: string): Promise<WorkspaceRelocationResult>;
  remove(repositoryId: string, path: string): Promise<void>;
}

export function normalizeWorkspacePath(path: string): string {
  const segments = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segments.some(segment => segment === '.' || segment === '..')) {
    throw new Error('Workspace paths cannot contain relative segments.');
  }
  return segments.join('/');
}

const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|clock\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;
const FORBIDDEN_WORKSPACE_NAME_CHARACTER = /[<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;

/**
 * Identity used only to decide whether two sibling names would collide on a
 * case-insensitive or Unicode-normalizing filesystem. Display names are not
 * rewritten by this key; a newly entered name is stored in NFC.
 */
export function workspaceNameCollisionKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

export function findWorkspaceNameCollision(
  name: string,
  siblingNames: Iterable<string>,
): string | null {
  const key = workspaceNameCollisionKey(name);
  for (const sibling of siblingNames) {
    if (workspaceNameCollisionKey(sibling) === key) return sibling;
  }
  return null;
}

/**
 * Validates a name the user is about to create, rename to, move onto or
 * import. This is deliberately stricter than accepting an existing remote
 * path: GitHub can hold names Windows cannot check out, and GitNotes must
 * not create more of them. Existing remote files use
 * isSafeLegacyWorkspacePathSegment instead and remain openable.
 */
export function validateWorkspaceName(name: string): string {
  const normalized = name.trim().normalize('NFC');
  if (!normalized || normalized === '.' || normalized === '..' || /[\/\\]/.test(normalized)) {
    throw new Error('Назва не може бути порожньою і не може містити символи / або \\. Приберіть їх і спробуйте ще раз.');
  }
  if (FORBIDDEN_WORKSPACE_NAME_CHARACTER.test(normalized)) {
    throw new Error('Назва містить символ, який Windows не дозволяє у назвах файлів (< > : " | ? * або керувальний символ). Замініть його і спробуйте ще раз.');
  }
  if (normalized.endsWith('.')) {
    throw new Error('Назва не може закінчуватися крапкою: Windows прибере її й файл стане іншим. Приберіть крапку в кінці.');
  }
  if (WINDOWS_RESERVED_NAME.test(normalized)) {
    throw new Error(`«${normalized}» — службова назва Windows, такий файл не вдасться відкрити на Windows. Додайте до назви ще слово.`);
  }
  if (new TextEncoder().encode(normalized).length > 255) {
    throw new Error('Назва занадто довга: одна назва файла або папки може мати щонайбільше 255 байтів. Скоротіть її.');
  }
  return normalized;
}

/**
 * Structural safety for a path that already exists in a repository. Legacy
 * names with Windows-forbidden characters, reserved stems, trailing dots or
 * spaces, or a non-NFC spelling must still open; only traversal and segment
 * ambiguity are rejected here.
 */
export function isSafeLegacyWorkspacePathSegment(segment: string): boolean {
  return Boolean(segment)
    && segment !== '.'
    && segment !== '..'
    && !/[\/\\\0]/.test(segment);
}

export function isSafeLegacyWorkspacePath(path: string): boolean {
  if (!path) return false;
  try {
    if (normalizeWorkspacePath(path) !== path) return false;
  } catch {
    return false;
  }
  return path.split('/').every(isSafeLegacyWorkspacePathSegment);
}

export function parentWorkspacePath(path: string): string {
  const normalized = normalizeWorkspacePath(path);
  const separator = normalized.lastIndexOf('/');
  return separator < 0 ? '' : normalized.slice(0, separator);
}

export function workspacePathName(path: string): string {
  const normalized = normalizeWorkspacePath(path);
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

/** Files used only to preserve repository structure are not user-facing workspace documents. */
export function isWorkspaceSystemFile(nameOrPath: string): boolean {
  return nameOrPath.replace(/\\/g, '/').split('/').at(-1) === '.gitkeep';
}

/** Resolve an internal Markdown link to a repository-relative workspace path.
 * Absolute URLs are accepted only when they use the current GitNotes origin.
 * Relative destinations are resolved against the note directory; root-relative
 * destinations are resolved from the repository root.
 */
export function resolveWorkspaceLinkPath(documentPath: string, target: string, currentOrigin: string): string | null {
  const value = String(target ?? '').trim();
  if (!value || value.startsWith('#')) return null;
  try {
    if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//')) {
      const url = new URL(value, currentOrigin);
      if (url.origin !== new URL(currentOrigin).origin || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
      return resolveWorkspaceAssetPath(documentPath, url.pathname);
    }
    return resolveWorkspaceAssetPath(documentPath, value);
  } catch {
    return null;
  }
}

/** Resolve a Markdown image target against the directory containing its note. */
export function resolveWorkspaceAssetPath(documentPath: string, target: string): string | null {
  let value = String(target ?? '').trim();
  if (!value || value.startsWith('#') || value.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(value)) return null;
  const suffix = value.search(/[?#]/u);
  if (suffix >= 0) value = value.slice(0, suffix);
  try { value = decodeURIComponent(value); } catch { return null; }
  if (!value || value.includes('\0')) return null;
  const segments = value.startsWith('/') ? [] : parentWorkspacePath(documentPath).split('/').filter(Boolean);
  for (const segment of value.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!segments.length) return null;
      segments.pop();
    } else {
      if (segment.includes('\0')) return null;
      segments.push(segment);
    }
  }
  return segments.join('/') || null;
}
