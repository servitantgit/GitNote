import {
  detectDocumentFormat,
  isPlainTextFormatId,
  PLAIN_TEXT_EXTENSIONS,
  PLAIN_TEXT_FILE_NAMES,
  type DocumentFormat,
  type DocumentFormatId,
} from './document-format';

export type DocumentViewerKind = 'office' | 'html' | 'pdf' | 'image' | 'text' | 'unsupported';

export interface DocumentCapabilities {
  view: boolean;
  edit: boolean;
  import: boolean;
  export: boolean;
  print: boolean;
}

export interface DocumentHandlerDescriptor {
  viewer: DocumentViewerKind;
  capabilities: DocumentCapabilities;
  /** Explicitly importable extensions. Detection aliases are not automatically importable. */
  importExtensions: readonly string[];
}

export interface DocumentOpenTarget {
  format: DocumentFormat;
  handler: DocumentHandlerDescriptor;
}

const unsupportedCapabilities: DocumentCapabilities = {
  view: false,
  edit: false,
  import: false,
  export: true,
  print: false,
};

const HANDLERS: Record<DocumentFormatId, DocumentHandlerDescriptor> = {
  markdown: {
    viewer: 'office',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    importExtensions: ['md'],
  },
  html: {
    viewer: 'html',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    importExtensions: ['html'],
  },
  docx: {
    viewer: 'office',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    importExtensions: ['docx'],
  },
  xlsx: {
    viewer: 'office',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    importExtensions: ['xlsx'],
  },
  pptx: {
    viewer: 'office',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    importExtensions: ['pptx'],
  },
  pdf: {
    viewer: 'pdf',
    capabilities: { view: true, edit: false, import: true, export: true, print: true },
    importExtensions: ['pdf'],
  },
  image: {
    viewer: 'image',
    capabilities: { view: true, edit: false, import: true, export: true, print: false },
    importExtensions: ['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico'],
  },
  text: {
    viewer: 'text',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    // Every plain-text extension is importable, generated from the format
    // registry so detection and import cannot drift apart. Dotfile names
    // (.gitignore and friends) are importable by exact name; their
    // pseudo-extensions below only feed the file-picker accept filter.
    importExtensions: [
      ...PLAIN_TEXT_EXTENSIONS,
      ...PLAIN_TEXT_FILE_NAMES
        .filter(name => name.startsWith('.'))
        .map(name => name.slice(1)),
    ],
  },
  csv: {
    viewer: 'text',
    capabilities: { view: true, edit: true, import: true, export: true, print: true },
    importExtensions: ['csv', 'tsv'],
  },
  audio: { viewer: 'unsupported', capabilities: unsupportedCapabilities, importExtensions: [] },
  video: { viewer: 'unsupported', capabilities: unsupportedCapabilities, importExtensions: [] },
  archive: { viewer: 'unsupported', capabilities: unsupportedCapabilities, importExtensions: [] },
  unknown: { viewer: 'unsupported', capabilities: unsupportedCapabilities, importExtensions: [] },
};

/** Resolves a file's current viewer and operations without coupling the domain to React or storage. */
export function resolveDocumentOpenTarget(fileName: string, mediaType = ''): DocumentOpenTarget {
  const format = detectDocumentFormat(fileName, mediaType);
  return { format, handler: HANDLERS[format.id] };
}

/** Keeps import validation and the file-picker filter aligned with explicitly supported imports. */
const IMPORTABLE_TEXT_FILE_NAMES = new Set<string>(PLAIN_TEXT_FILE_NAMES);

export function canImportDocument(fileName: string, mediaType = ''): boolean {
  const { format, handler } = resolveDocumentOpenTarget(fileName, mediaType);
  if (!handler.capabilities.import) return false;
  const baseName = (fileName.trim().split(/[\\/]/u).at(-1) ?? '').toLowerCase();
  if (isPlainTextFormatId(format.id)
    && (IMPORTABLE_TEXT_FILE_NAMES.has(baseName) || baseName.startsWith('.env.'))) return true;
  return format.extension !== null && handler.importExtensions.includes(format.extension);
}

export function getImportableDocumentExtensions(): string[] {
  return [...new Set(Object.values(HANDLERS).flatMap(handler => handler.importExtensions))].sort();
}

