export interface ExternalDropFile {
  file: File;
  /** Path relative to the drop target, including the dropped folder name. */
  relativePath: string;
}

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, failure?: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: FileSystemEntryLike[]) => void, failure?: (error: unknown) => void) => void;
  };
}

async function collectEntry(entry: FileSystemEntryLike, prefix: string, out: ExternalDropFile[]): Promise<void> {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>(resolve => {
      entry.file?.(resolve, () => resolve(null));
    });
    if (file) out.push({ file, relativePath: path });
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntryLike[]>(resolve => {
        reader.readEntries(resolve, () => resolve([]));
      });
      if (!batch.length) break;
      for (const child of batch) await collectEntry(child, path, out);
    }
  }
}

/**
 * Collects files dropped from the OS, recursing into dropped folders and
 * preserving their structure. Falls back to the flat file list when the
 * FileSystem entry API is unavailable.
 */
export async function collectExternalDropFiles(dataTransfer: DataTransfer): Promise<ExternalDropFile[]> {
  const entries = Array.from(dataTransfer.items ?? [])
    .filter(item => item.kind === 'file')
    .map(item => (item as unknown as { webkitGetAsEntry?: () => FileSystemEntryLike | null }).webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntryLike => entry !== null);
  if (!entries.length) {
    return Array.from(dataTransfer.files ?? []).map(file => ({ file, relativePath: file.name }));
  }
  const out: ExternalDropFile[] = [];
  for (const entry of entries) await collectEntry(entry, '', out);
  return out;
}
