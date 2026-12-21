import { describe, expect, it } from 'vitest';
import { collectExternalDropFiles } from './external-drop';

function fileEntry(name: string) {
  return {
    isFile: true, isDirectory: false, name,
    file: (success: (file: File) => void) => success(new File(['x'], name)),
  };
}

function folderEntry(name: string, children: unknown[]) {
  let served = false;
  return {
    isFile: false, isDirectory: true, name,
    createReader: () => ({
      readEntries: (success: (entries: unknown[]) => void) => {
        success(served ? [] : children);
        served = true;
      },
    }),
  };
}

describe('collectExternalDropFiles', () => {
  it('recurses into dropped folders preserving relative paths', async () => {
    const entry = folderEntry('Notes', [fileEntry('a.md'), folderEntry('Sub', [fileEntry('b.md')])]);
    const dataTransfer = {
      items: [{ kind: 'file', webkitGetAsEntry: () => entry }],
      files: [],
    } as unknown as DataTransfer;
    const files = await collectExternalDropFiles(dataTransfer);
    expect(files.map(item => item.relativePath)).toEqual(['Notes/a.md', 'Notes/Sub/b.md']);
  });

  it('falls back to the flat file list without the entry API', async () => {
    const file = new File(['x'], 'a.md');
    const dataTransfer = { items: [], files: [file] } as unknown as DataTransfer;
    const files = await collectExternalDropFiles(dataTransfer);
    expect(files).toEqual([{ file, relativePath: 'a.md' }]);
  });
});
