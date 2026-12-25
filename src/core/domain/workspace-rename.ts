import { PLAIN_TEXT_FILE_NAMES } from './document-format';
import { validateWorkspaceName, type WorkspaceNodeKind } from './workspace-file-system';

export type WorkspaceRenameKind = 'folder' | 'file' | 'whole-name' | 'extensionless';

export interface WorkspaceRenameParts {
  kind: WorkspaceRenameKind;
  /** Editable part in the normal rename dialog. Whole-name files keep their full name here. */
  baseName: string;
  /** Locked suffix including its leading dot, or an empty string. */
  suffix: string;
  /** True when the full name identifies the file type (.gitignore, Dockerfile, LICENSE, …). */
  wholeNameProtected: boolean;
}

export interface WorkspaceRenameInput {
  originalName: string;
  nodeKind: WorkspaceNodeKind;
  baseName: string;
  /** Advanced-mode extension without a required leading dot. Undefined keeps the original suffix. */
  extension?: string;
  /** Advanced-mode full name for whole-name files. */
  fullName?: string;
  advanced?: boolean;
}

export interface WorkspaceRenameResult {
  name: string;
  extensionChanged: boolean;
  /** The user typed the locked suffix into the base name and it was removed to avoid duplication. */
  removedTypedSuffix: boolean;
  /** A different dotted ending typed in normal mode stayed part of the base name. */
  typedSuffixKeptInBaseName: string | null;
}

const WHOLE_NAME_FILES = new Set<string>(PLAIN_TEXT_FILE_NAMES);
const COMPOUND_SUFFIXES = [
  '.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst', '.tar.lz4',
  '.min.js', '.min.css', '.d.ts', '.d.mts', '.d.cts',
] as const;

function isWholeNameFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (WHOLE_NAME_FILES.has(lower)) return true;
  if (lower.startsWith('.env.')) return true;
  // A single leading dot is the name itself (.gitignore, .myrc), not an extension.
  return name.startsWith('.') && name.indexOf('.', 1) === -1;
}

/**
 * Splits a file name into the part a non-technical user may edit and the
 * suffix that determines how the file opens. Folders have no suffix.
 */
export function splitWorkspaceRenameName(name: string, nodeKind: WorkspaceNodeKind): WorkspaceRenameParts {
  if (nodeKind === 'folder') {
    return { kind: 'folder', baseName: name, suffix: '', wholeNameProtected: false };
  }
  if (isWholeNameFile(name)) {
    return { kind: 'whole-name', baseName: name, suffix: '', wholeNameProtected: true };
  }
  const lower = name.toLowerCase();
  const compound = COMPOUND_SUFFIXES.find(suffix => lower.endsWith(suffix) && name.length > suffix.length);
  if (compound) {
    return {
      kind: 'file',
      baseName: name.slice(0, -compound.length),
      suffix: name.slice(-compound.length),
      wholeNameProtected: false,
    };
  }
  const dot = name.lastIndexOf('.');
  if (dot > 0) {
    // Includes a trailing dot: "report." keeps "." locked until advanced mode removes it.
    return { kind: 'file', baseName: name.slice(0, dot), suffix: name.slice(dot), wholeNameProtected: false };
  }
  return { kind: 'extensionless', baseName: name, suffix: '', wholeNameProtected: false };
}

function validateBaseName(value: string, folder: boolean): string {
  const baseName = validateWorkspaceName(value);
  if (!folder && baseName.endsWith('.')) {
    throw new Error('Назва файла не може закінчуватися крапкою. Приберіть крапку в кінці.');
  }
  return baseName;
}

function normalizeExtension(value: string): string {
  const extension = value.trim().replace(/^\.+/u, '');
  if (!extension) return '';
  if (/[\/\\\0\s]/u.test(extension) || extension.endsWith('.') || extension.includes('..')) {
    throw new Error('Розширення має бути одним закінченням назви, наприклад docx або tar.gz, без пробілів і символів / або \\.');
  }
  return `.${extension}`;
}

function typedDottedEnding(baseName: string): string | null {
  const dot = baseName.lastIndexOf('.');
  if (dot <= 0 || dot === baseName.length - 1) return null;
  const ending = baseName.slice(dot);
  return /^[\p{L}\p{N}._+-]+$/u.test(ending) ? ending : null;
}

/**
 * Builds the final name for the rename dialog.
 *
 * Normal mode can never change the suffix: typing the same suffix into the
 * base name is normalized away, and a different dotted ending remains part
 * of the base name (the preview shows e.g. report.pdf.docx). Only explicit
 * advanced mode may change/remove/add an extension or replace a whole-name
 * file name.
 */
export function composeWorkspaceRenameName(input: WorkspaceRenameInput): WorkspaceRenameResult {
  const parts = splitWorkspaceRenameName(input.originalName, input.nodeKind);

  if (parts.kind === 'folder') {
    return {
      name: validateWorkspaceName(input.baseName),
      extensionChanged: false,
      removedTypedSuffix: false,
      typedSuffixKeptInBaseName: null,
    };
  }

  if (input.advanced && parts.wholeNameProtected) {
    const name = validateWorkspaceName(input.fullName ?? input.baseName);
    return {
      name,
      extensionChanged: name !== input.originalName,
      removedTypedSuffix: false,
      typedSuffixKeptInBaseName: null,
    };
  }

  if (parts.wholeNameProtected && !input.advanced && input.baseName.trim() !== input.originalName) {
    throw new Error('Ця назва сама визначає тип файла. Щоб змінити її, увімкніть «Змінити розширення».');
  }

  let baseName = validateBaseName(input.baseName, false);
  const suffix = input.advanced && input.extension !== undefined
    ? normalizeExtension(input.extension)
    : parts.suffix;
  let removedTypedSuffix = false;
  if (suffix) {
    while (baseName.length > suffix.length
      && baseName.toLowerCase().endsWith(suffix.toLowerCase())) {
      baseName = validateBaseName(baseName.slice(0, -suffix.length), false);
      removedTypedSuffix = true;
    }
    if (baseName.toLowerCase() === suffix.toLowerCase()) {
      throw new Error('Назва файла не може складатися лише з розширення. Введіть назву перед ним.');
    }
  }
  if (!input.advanced && parts.kind === 'extensionless') {
    const typedEnding = typedDottedEnding(baseName);
    if (typedEnding) {
      throw new Error(`«${typedEnding}» стане розширенням і може змінити тип файла. Щоб додати його, увімкніть «Змінити розширення».`);
    }
  }
  const typedEnding = !input.advanced && parts.suffix ? typedDottedEnding(baseName) : null;
  return {
    name: validateWorkspaceName(`${baseName}${suffix}`),
    extensionChanged: suffix.toLowerCase() !== parts.suffix.toLowerCase(),
    removedTypedSuffix,
    typedSuffixKeptInBaseName: typedEnding && typedEnding.toLowerCase() !== parts.suffix.toLowerCase()
      ? typedEnding
      : null,
  };
}
