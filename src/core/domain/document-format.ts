export type DocumentFormatId =
  | 'markdown' | 'html' | 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'text'
  | 'csv' | 'image' | 'audio' | 'video' | 'archive' | 'unknown';

export type DocumentFormatCategory = 'text' | 'office' | 'pdf' | 'media' | 'archive' | 'unknown';

export interface DocumentFormat {
  id: DocumentFormatId;
  category: DocumentFormatCategory;
  extension: string | null;
  mimeType: string | null;
}

interface FormatDefinition {
  id: DocumentFormatId;
  category: DocumentFormatCategory;
  extensions: readonly string[];
  mimeTypes: readonly string[];
  /** Exact basenames (lowercase) that identify the format without an extension. */
  fileNames?: readonly string[];
}

/**
 * Extensions that open in the plain-text editor exactly as stored: no
 * conversion, no syntax highlighting, encoding and line endings preserved.
 * CSV/TSV keep their own format id (spreadsheet icon, honest label) but use
 * the same editor; see isPlainTextFormatId.
 */
export const PLAIN_TEXT_EXTENSIONS = [
  // Plain documents and logs.
  'txt', 'log', 'text', 'asc', 'nfo', 'rst', 'adoc', 'srt', 'vtt',
  'diff', 'patch',
  // Configuration formats.
  'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'config',
  'properties', 'xml', 'env', 'plist', 'reg', 'inf', 'service', 'desktop',
  'cnf', 'hcl', 'tf', 'gradle', 'cmake', 'csproj', 'props', 'targets',
  'xaml', 'sln', 'lock',
  // Code. Editing source as plain text is not an IDE and does not pretend
  // to be one; it just stops a text file from being a dead binary.
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'css', 'scss',
  'sass', 'less', 'py', 'pyw', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1',
  'bat', 'cmd', 'sql', 'java', 'kt', 'kts', 'scala', 'groovy', 'c', 'h',
  'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'fs', 'fsx', 'vb', 'go',
  'rs', 'php', 'rb', 'swift', 'lua', 'pl', 'pm', 'r', 'hs', 'lhs', 'ml',
  'ex', 'exs', 'erl', 'clj', 'dart', 'vue', 'svelte', 'proto', 'graphql',
  'gql', 'bazel', 'bzl', 'nix', 'dhall', 'elm', 'purs', 'nim', 'zig', 'v',
  'd', 'pas', 'asm', 's',
] as const;

/** Exact basenames (lowercase) that are plain text without an extension. */
export const PLAIN_TEXT_FILE_NAMES = [
  '.gitignore', '.gitattributes', '.gitmodules', '.gitconfig', '.mailmap',
  '.git-blame-ignore-revs', '.gitmessage', '.gitkeep', '.keep',
  '.dockerignore', '.containerignore', '.npmignore', '.prettierignore',
  '.eslintignore', '.helmignore', '.gcloudignore', '.vercelignore',
  '.stylelintignore', '.markdownlintignore', '.bazelignore',
  '.editorconfig', '.npmrc', '.nvmrc', '.node-version', '.python-version',
  '.ruby-version', '.tool-versions', '.env', '.env.example', '.env.sample',
  '.env.template', '.env.dist',
  '.prettierrc', '.eslintrc', '.babelrc', '.stylelintrc', '.browserslistrc',
  '.markdownlintrc', '.huskyrc', '.lintstagedrc', '.commitlintrc',
  '.bowerrc', '.yarnrc', '.bazelrc', '.flake8', '.pylintrc', '.coveragerc',
  '.clang-format', '.clang-tidy',
  '.bashrc', '.zshrc', '.profile', '.bash_profile', '.zprofile', '.vimrc',
  'dockerfile', 'containerfile', 'makefile', 'justfile', 'tiltfile',
  'earthfile', 'procfile', 'gemfile', 'rakefile', 'pipfile', 'jenkinsfile',
  'vagrantfile', 'brewfile', 'podfile', 'fastfile', 'dangerfile',
  'build', 'codeowners',
  'license', 'licence', 'license-mit', 'license-apache', 'copying',
  'notice', 'authors', 'contributors', 'changelog',
] as const;

const FORMATS: readonly FormatDefinition[] = [
  { id: 'markdown', category: 'text', extensions: ['md', 'markdown', 'mdown', 'mkd'], mimeTypes: ['text/markdown', 'text/x-markdown'] },
  { id: 'html', category: 'text', extensions: ['html', 'htm'], mimeTypes: ['text/html', 'application/xhtml+xml'] },
  { id: 'docx', category: 'office', extensions: ['docx'], mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'] },
  { id: 'xlsx', category: 'office', extensions: ['xlsx'], mimeTypes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] },
  { id: 'pptx', category: 'office', extensions: ['pptx'], mimeTypes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'] },
  { id: 'pdf', category: 'pdf', extensions: ['pdf'], mimeTypes: ['application/pdf'] },
  { id: 'csv', category: 'text', extensions: ['csv', 'tsv'], mimeTypes: ['text/csv', 'text/tab-separated-values'] },
  {
    id: 'text',
    category: 'text',
    extensions: PLAIN_TEXT_EXTENSIONS,
    mimeTypes: [
      'text/plain', 'application/json', 'application/yaml', 'text/yaml',
      'application/toml', 'application/xml', 'text/xml',
      'text/javascript', 'application/javascript', 'text/css',
      'text/x-python', 'application/x-sh', 'text/x-shellscript',
    ],
    fileNames: PLAIN_TEXT_FILE_NAMES,
  },
  { id: 'image', category: 'media', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp', 'ico'], mimeTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/avif', 'image/bmp', 'image/x-icon'] },
  { id: 'audio', category: 'media', extensions: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac'], mimeTypes: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/flac'] },
  { id: 'video', category: 'media', extensions: ['mp4', 'webm', 'mov', 'm4v', 'ogv'], mimeTypes: ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'] },
  { id: 'archive', category: 'archive', extensions: ['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz'], mimeTypes: ['application/zip', 'application/x-7z-compressed', 'application/vnd.rar', 'application/x-tar', 'application/gzip', 'application/x-bzip2', 'application/x-xz'] },
];

const EXTENSION_INDEX = new Map(FORMATS.flatMap(format => format.extensions.map(extension => [extension, format] as const)));
const FILE_NAME_INDEX = new Map(FORMATS.flatMap(format => (format.fileNames ?? []).map(name => [name, format] as const)));
const MIME_INDEX = new Map(FORMATS.flatMap(format => format.mimeTypes.map(mimeType => [mimeType, format] as const)));

function extensionOf(fileName: string): string | null {
  const name = fileName.trim().split(/[\\/]/u).at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return null;
  return name.slice(dot + 1).toLowerCase();
}

function baseNameOf(fileName: string): string {
  return (fileName.trim().split(/[\\/]/u).at(-1) ?? '').toLowerCase();
}

/**
 * Plain-text files that commonly hold secrets. They stay readable/editable in
 * the workspace, but their contents must not be copied into the search index.
 */
export function isSensitivePlainTextFileName(fileName: string): boolean {
  const name = baseNameOf(fileName);
  if (name === '.npmrc' || name === '.pypirc' || name === '.netrc' || name === '.envrc') return true;
  if (name === '.env') return true;
  return name.startsWith('.env.')
    && !['.env.example', '.env.sample', '.env.template', '.env.dist'].includes(name);
}

/** Formats whose bytes are plain text in the dedicated editor (CSV/TSV included). */
export function isPlainTextFormatId(id: DocumentFormatId): boolean {
  return id === 'text' || id === 'csv';
}

/** Detects a file format without reading its contents. Known filenames and extensions take precedence over generic browser MIME metadata. */
export function detectDocumentFormat(fileName: string, mimeType = ''): DocumentFormat {
  const extension = extensionOf(fileName);
  const normalizedMime = (mimeType.split(';', 1)[0] ?? '').trim().toLowerCase();
  const baseName = baseNameOf(fileName);
  const definition = FILE_NAME_INDEX.get(baseName)
    ?? (baseName.startsWith('.env.') ? FILE_NAME_INDEX.get('.env') : undefined)
    ?? (extension ? EXTENSION_INDEX.get(extension) : undefined)
    ?? MIME_INDEX.get(normalizedMime);
  return {
    id: definition?.id ?? 'unknown',
    category: definition?.category ?? 'unknown',
    extension,
    mimeType: normalizedMime || null,
  };
}
