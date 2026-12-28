import { describe, expect, it, vi } from 'vitest';
import {
  documentVersionOf,
  StaleDocumentWriteError,
  type BinaryDocumentRecord,
  type DocumentRecord,
} from '../../core/domain/document-source';
import {
  GITHUB_FILE_SIZE_MAX_BYTES,
  GITHUB_FILE_SIZE_WARNING_BYTES,
} from '../../core/domain/github-file-size';
import {
  createBinaryDocumentOperationsController,
  type BinaryDocumentOperationsContext,
  type BinaryDocumentOperationsDependencies,
} from './binary-document-operations-controller';

const repository = {
  id: 'local-workspace',
  owner: 'local',
  name: 'Local',
  defaultBranch: 'main',
  selectedBranch: 'main',
};

const binaryDocument: BinaryDocumentRecord = {
  id: 'binary-1',
  repositoryId: 'local-workspace',
  title: 'report.docx',
  path: 'Documents/report.docx',
  content: new Blob(['original']),
  mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  size: 8,
  syncState: 'local',
  createdAt: 1,
  updatedAt: 1,
};

function createHarness(overrides: Partial<BinaryDocumentOperationsDependencies> = {}) {
  const context: BinaryDocumentOperationsContext = {
    saveState: 'saved',
    activeRepositoryId: repository.id,
    activeRepository: repository,
    selectedBranch: 'main',
    defaultBranch: 'main',
    selectedFolderPath: 'Documents',
    binaryDocuments: { 'binary-1': binaryDocument },
    activeDocument: binaryDocument,
    workingTreeCommitting: false,
  };
  const dependencies: BinaryDocumentOperationsDependencies = {
    localRepositoryId: 'local-workspace',
    getContext: vi.fn(() => context),
    createOfficeDocumentBlob: vi.fn().mockResolvedValue(new Blob(['office'])),
    validateName: vi.fn(name => name),
    canImport: vi.fn(() => true),
    listFolder: vi.fn().mockResolvedValue([]),
    createBinaryDocument: vi.fn().mockResolvedValue(undefined),
    createNoteDocument: vi.fn(async (note: DocumentRecord) => note),
    onNoteImported: vi.fn(),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    listWorkspaceNodes: vi.fn().mockResolvedValue([]),
    replaceWorkspaceFile: vi.fn(async (_repo: string, path: string, content: Blob) => ({
      ...binaryDocument, path, title: path.split('/').at(-1)!, content, size: content.size,
    })),
    replaceWorkspaceNote: vi.fn(async (_repo: string, path: string, content: string) => ({
      note: {
        id: 'note-1', repositoryId: _repo, title: path.split('/').at(-1)!.replace(/\.md$/i, ''),
        path, content, syncState: 'dirty' as const, createdAt: 1, updatedAt: 2,
      },
    })),
    createFolder: vi.fn().mockResolvedValue(undefined),
    setStorageNotice: vi.fn(),
    readBinaryDocument: vi.fn().mockResolvedValue(binaryDocument),
    writeBinaryDocument: vi.fn().mockResolvedValue(undefined),
    removeWorkspaceFile: vi.fn().mockResolvedValue(undefined),
    removeBinaryDocument: vi.fn().mockResolvedValue(undefined),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    requestChoice: vi.fn().mockResolvedValue('skip'),
    openTab: vi.fn(),
    closeTab: vi.fn(),
    persistWorkspace: vi.fn(),
    setBinaryDocuments: vi.fn(),
    setBinaryUiState: vi.fn(),
    setStorageError: vi.fn(),
    ...overrides,
    requestCreate: overrides.requestCreate ?? vi.fn().mockResolvedValue('Без назви.docx'),
  };
  return { controller: createBinaryDocumentOperationsController(dependencies), dependencies };
}

describe('binary document operations controller', () => {
  it('creates a blank Office document in the selected folder and opens it', async () => {
    const harness = createHarness();
    await harness.controller.createOfficeDocument('docx');

    expect(harness.dependencies.createBinaryDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Без назви.docx', path: 'Documents/Без назви.docx' }),
      'Documents/Без назви.docx',
    );
    expect(harness.dependencies.openTab).toHaveBeenCalledWith(expect.objectContaining({
      id: 'binary:binary-1',
      repositoryId: 'local-workspace',
      branch: 'main',
    }));
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.setStorageError).toHaveBeenLastCalledWith(null);
  });

  it('creates an Office document using the filename entered before creation', async () => {
    const harness = createHarness({ requestCreate: vi.fn().mockResolvedValue('Quarterly report.docx') });
    await harness.controller.createOfficeDocument('docx');

    expect(harness.dependencies.requestCreate).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Створити документ Word',
      label: 'Назва документа Word',
      targetFolder: 'Documents',
      extension: '.docx',
    }));
    expect(harness.dependencies.createBinaryDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Quarterly report.docx', path: 'Documents/Quarterly report.docx' }),
      'Documents/Quarterly report.docx',
    );
  });

  it('passes existing sibling names to the create form so collisions stay inline', async () => {
    const harness = createHarness({
      listFolder: vi.fn().mockResolvedValue([{ name: 'Без назви.docx' }]),
      requestCreate: vi.fn().mockResolvedValue(null),
    });
    await harness.controller.createOfficeDocument('docx');

    expect(harness.dependencies.requestCreate).toHaveBeenCalledWith(expect.objectContaining({
      siblingNames: ['Без назви.docx'],
    }));
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
  });

  it('imports only supported files and persists the resulting binary tab', async () => {
    const harness = createHarness();
    const file = new File(['payload'], 'diagram.svg', { type: 'image/svg+xml' });
    await harness.controller.importBinaryDocument(file);

    expect(harness.dependencies.canImport).toHaveBeenCalledWith('diagram.svg', 'image/svg+xml');
    expect(harness.dependencies.createBinaryDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'diagram.svg', path: 'Documents/diagram.svg', content: file }),
      'Documents/diagram.svg',
    );
    expect(harness.dependencies.openTab).toHaveBeenCalledOnce();
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
  });

  it('rejects unsupported imports without writing a document', async () => {
    const harness = createHarness({ canImport: vi.fn(() => false) });
    await harness.controller.importBinaryDocument(new File(['x'], 'script.exe'));

    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(
      'Підтримуються формати DOCX, XLSX, PPTX, MD, TXT і текстові конфіги (JSON, YAML, TOML, INI, XML, .gitignore), HTML, SVG, PDF та поширені формати зображень.',
    );
  });

  it('persists edited binary content and clears its dirty state', async () => {
    const harness = createHarness();
    const content = new Blob(['updated']);
    await harness.controller.saveBinaryDocument('binary-1', content);

    expect(harness.dependencies.writeBinaryDocument).toHaveBeenCalledWith('binary-1', content, documentVersionOf(binaryDocument));
    expect(harness.dependencies.readBinaryDocument).toHaveBeenCalledWith('binary-1');
    expect(harness.dependencies.setBinaryUiState).toHaveBeenCalledWith(expect.any(Function));
    expect(harness.dependencies.setStorageError).toHaveBeenLastCalledWith(null);
  });

  it('keeps save errors observable and rethrows them to the viewer', async () => {
    const error = new Error('disk full');
    const harness = createHarness({ writeBinaryDocument: vi.fn().mockRejectedValue(error) });

    await expect(harness.controller.saveBinaryDocument('binary-1', new Blob(['updated']))).rejects.toBe(error);
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith('disk full');
  });

  it('passes a forced expected version after a stale-window conflict and stays quiet about it', async () => {
    const stale = new StaleDocumentWriteError('binary-1', documentVersionOf(binaryDocument), binaryDocument);
    const harness = createHarness({ writeBinaryDocument: vi.fn().mockRejectedValue(stale) });
    await expect(harness.controller.saveBinaryDocument('binary-1', new Blob(['mine']))).rejects.toBe(stale);
    // App shows the recovery dialog; no generic storage error on top of it.
    expect(harness.dependencies.setStorageError).not.toHaveBeenCalledWith(stale.message);

    const forced = { ...documentVersionOf(binaryDocument), updatedAt: 99 };
    const ok = createHarness();
    await ok.controller.saveBinaryDocument('binary-1', new Blob(['mine']), forced);
    expect(ok.dependencies.writeBinaryDocument).toHaveBeenCalledWith('binary-1', expect.any(Blob), forced);
  });

  it('confirms deletion before removing the file, tab and binary state', async () => {
    const harness = createHarness();
    await harness.controller.deleteActiveBinaryDocument();

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledOnce();
    expect(harness.dependencies.removeWorkspaceFile).toHaveBeenCalledWith('local-workspace', 'Documents/report.docx');
    expect(harness.dependencies.closeTab).toHaveBeenCalledWith('binary:binary-1');
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledOnce();
  });

  it('does not delete a binary document when confirmation is declined', async () => {
    const harness = createHarness({ requestConfirmation: vi.fn().mockResolvedValue(false) });
    await harness.controller.deleteActiveBinaryDocument();

    expect(harness.dependencies.removeWorkspaceFile).not.toHaveBeenCalled();
    expect(harness.dependencies.closeTab).not.toHaveBeenCalled();
  });

  it('imports a dropped folder preserving structure and skipping unsupported files', async () => {
    const harness = createHarness({ canImport: vi.fn(name => name.endsWith('.md')) });
    await harness.controller.importExternalFiles([
      { file: new File(['a'], 'a.md'), relativePath: 'Notes/a.md' },
      { file: new File(['b'], 'b.md'), relativePath: 'Notes/Sub/b.md' },
      { file: new File(['x'], 'x.exe'), relativePath: 'Notes/x.exe' },
    ], 'Documents');
    expect(harness.dependencies.createFolder).toHaveBeenCalledWith('local-workspace', 'Documents', 'Notes');
    expect(harness.dependencies.createFolder).toHaveBeenCalledWith('local-workspace', 'Documents/Notes', 'Sub');
    expect(harness.dependencies.createNoteDocument).toHaveBeenCalledTimes(2);
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.title).toBe('Результат імпорту');
    expect(report.message).toContain('Цільова папка: Documents');
    expect(report.message).toContain('Імпортовано файлів: 2');
    expect(report.details).toContain('Імпортовано: Documents/Notes/a.md');
    expect(report.details).toContain('Пропущено: Documents/Notes/x.exe — непідтримуваний формат');
  });
  const githubContext = {
    saveState: 'saved' as const,
    activeRepositoryId: 'owner/repo',
    activeRepository: { id: 'owner/repo', owner: 'owner', name: 'repo', defaultBranch: 'main', selectedBranch: 'main', isPrivate: false },
    selectedBranch: 'main',
    defaultBranch: 'main',
    selectedFolderPath: '',
    binaryDocuments: {},
    activeDocument: null,
    workingTreeCommitting: false,
  };
  const dropFiles = [
    { file: new File(['a'], 'a.md'), relativePath: 'a.md' },
    { file: new File(['s'], '.env'), relativePath: '.env' },
    { file: new File(['g'], 'config'), relativePath: '.git/config' },
    { file: new File(['k'], 'key.pem'), relativePath: 'key.pem' },
  ];

  it('quarantines sensitive drop files in a GitHub workspace: skip imports the rest only', async () => {
    const harness = createHarness({
      getContext: vi.fn(() => githubContext),
      canImport: vi.fn(name => name.endsWith('.md') || name === '.env' || name === 'config'),
      requestChoice: vi.fn().mockResolvedValue('skip'),
    });
    await harness.controller.importExternalFiles(dropFiles, '');
    const choice = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(choice.details).toContain('.env');
    expect(choice.details).toContain('.git/config');
    expect(choice.details).toContain('key.pem');
    expect(choice.message).toContain('публічний');
    expect(harness.dependencies.createNoteDocument).toHaveBeenCalledTimes(1);
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.createFolder).not.toHaveBeenCalled();
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.details).toContain('Пропущено: .env — схоже на секрети');
    expect(report.details).toContain('Імпортовано: a.md');
  });

  it('imports confirmable sensitive files only after explicit include, never .git or keys', async () => {
    const harness = createHarness({
      getContext: vi.fn(() => githubContext),
      canImport: vi.fn(name => name.endsWith('.md') || name === '.env' || name === 'config'),
      requestChoice: vi.fn().mockResolvedValue('include'),
    });
    await harness.controller.importExternalFiles(dropFiles, '');
    expect((harness.dependencies.createNoteDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['a.md']);
    expect((harness.dependencies.createBinaryDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['.env']);
  });

  it('cancel creates nothing at all, including folders', async () => {
    const harness = createHarness({
      getContext: vi.fn(() => githubContext),
      canImport: vi.fn(() => true),
      requestChoice: vi.fn().mockResolvedValue(null),
    });
    await harness.controller.importExternalFiles(dropFiles, 'Docs');
    expect(harness.dependencies.createNoteDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.createFolder).not.toHaveBeenCalled();
  });

  it('local workspace imports confirmable files with a named notice and no dialog', async () => {
    const harness = createHarness({
      canImport: vi.fn(name => name.endsWith('.md') || name === '.env' || name === 'config'),
    });
    await harness.controller.importExternalFiles(dropFiles, 'Documents');
    expect((harness.dependencies.createNoteDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['Documents/a.md']);
    expect((harness.dependencies.createBinaryDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['Documents/.env']);
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.title).toBe('Результат імпорту');
    expect(report.message).toContain('Схоже на секрети імпортовано лише в цей браузер');
    expect(report.details).toContain('Пропущено: Documents/.git/config — схоже на секрети');
  });

  it('.env.example imports without a quarantine dialog in a GitHub workspace', async () => {
    const harness = createHarness({
      getContext: vi.fn(() => githubContext),
      canImport: vi.fn(() => true),
    });
    await harness.controller.importExternalFiles(
      [{ file: new File(['x'], '.env.example'), relativePath: '.env.example' }], '',
    );
    const calls = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].title).toBe('Результат імпорту');
    expect(harness.dependencies.createBinaryDocument).toHaveBeenCalledTimes(1);
  });

  it('single-file picker .env in a GitHub workspace goes through the same choice', async () => {
    const harness = createHarness({
      getContext: vi.fn(() => ({ ...githubContext, selectedFolderPath: '' })),
      canImport: vi.fn(() => true),
      requestChoice: vi.fn().mockResolvedValue('skip'),
    });
    await harness.controller.importBinaryDocument(new File(['s'], '.env'));
    expect(harness.dependencies.requestChoice).toHaveBeenCalledOnce();
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
  });


  const existingNode = (path: string, documentKind: 'note' | 'binary' | 'remote' = 'binary') => ({
    id: `node-${path}`, repositoryId: 'local-workspace', path,
    parentPath: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
    name: path.split('/').at(-1)!, kind: 'file' as const,
    documentId: documentKind === 'remote' ? undefined : documentKind === 'note' ? 'note-1' : 'binary-1',
    documentKind, documentUpdatedAt: 1,
    documentVersion: documentKind === 'remote' ? undefined : {
      updatedAt: 1, baseSha: 'base-sha', syncState: 'clean' as const, path,
    },
    documentSyncState: documentKind === 'remote' ? undefined : 'clean' as const,
    createdAt: 1, updatedAt: 1,
  });

  it('picker collision: skip writes nothing, keep-both renames, replace overwrites in place', async () => {
    const nodes = [existingNode('Documents/report.docx')];
    const skip = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('skip'),
    });
    await skip.controller.importBinaryDocument(new File(['new'], 'report.docx'));
    expect(skip.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(skip.dependencies.replaceWorkspaceFile).not.toHaveBeenCalled();
    expect(skip.dependencies.setStorageNotice).toHaveBeenCalledWith(
      expect.stringContaining('Пропущено: Documents/report.docx'),
    );

    const keep = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('keep-both'),
    });
    await keep.controller.importBinaryDocument(new File(['new'], 'report.docx'));
    expect(keep.dependencies.createBinaryDocument).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'Documents/report (2).docx' }),
      'Documents/report (2).docx',
    );

    const replace = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('replace'),
    });
    const file = new File(['new'], 'report.docx');
    await replace.controller.importBinaryDocument(file);
    expect(replace.dependencies.replaceWorkspaceFile).toHaveBeenCalledWith(
      'local-workspace', 'Documents/report.docx', file, file.type || 'application/octet-stream', 1,
    );
    expect(replace.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(replace.dependencies.openTab).toHaveBeenCalledOnce();
  });

  it('drop report names note/folder/duplicate/unsupported collisions and cancel writes nothing', async () => {
    const nodes = [
      existingNode('Documents/Note.md', 'note'),
      { ...existingNode('Documents/Folder'), kind: 'folder' as const, documentId: undefined, documentKind: 'remote' as const },
    ];
    const harness = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      canImport: vi.fn(name => name.endsWith('.md') || name === 'Folder'),
      requestChoice: vi.fn()
        .mockResolvedValueOnce('keep-both')
        .mockResolvedValueOnce('ok'),
    });
    await harness.controller.importExternalFiles([
      { file: new File(['a'], 'Note.md'), relativePath: 'Note.md' },
      { file: new File(['b'], 'Folder'), relativePath: 'Folder' },
      { file: new File(['c'], 'new.md'), relativePath: 'new.md' },
      { file: new File(['d'], 'new.md'), relativePath: 'new.md' },
      { file: new File(['x'], 'x.exe'), relativePath: 'x.exe' },
    ], 'Documents');
    expect((harness.dependencies.createNoteDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual([
      'Documents/Note (2).md',
      'Documents/new.md',
      'Documents/new (2).md',
    ]);
    expect((harness.dependencies.createBinaryDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['Documents/Folder (2)']);
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.details).toContain('Залишено обидва: Documents/Note.md → Documents/Note (2).md');
    expect(report.details).toContain('дубль у цьому ж імпорті');
    expect(report.details).toContain('Пропущено: Documents/x.exe — непідтримуваний формат');

    const cancelled = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue(null),
    });
    await cancelled.controller.importExternalFiles(
      [{ file: new File(['a'], 'Note.md'), relativePath: 'Note.md' }], 'Documents',
    );
    expect(cancelled.dependencies.createNoteDocument).not.toHaveBeenCalled();
    expect(cancelled.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(cancelled.dependencies.createFolder).not.toHaveBeenCalled();
  });

  it('picker .md creates and opens a real note, stripping BOM and preserving CRLF', async () => {
    const harness = createHarness();
    const bytes = new Uint8Array([
      0xef, 0xbb, 0xbf, ...new TextEncoder().encode('# Заголовок\r\n\r\nТекст\r\n'),
    ]);
    await harness.controller.importBinaryDocument(new File([bytes], 'Imported.md'));
    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.dependencies.createNoteDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Imported',
        path: 'Documents/Imported.md',
        content: '# Заголовок\r\n\r\nТекст\r\n',
        syncState: 'local',
      }),
      'Documents/Imported.md',
    );
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.openTab).toHaveBeenCalledWith(
      expect.objectContaining({ documentType: 'note', title: 'Imported' }),
    );
  });

  it('invalid UTF-8 .md is named and skipped without folders, while valid batch files import', async () => {
    const harness = createHarness({ canImport: vi.fn(() => true) });
    await harness.controller.importExternalFiles([
      {
        file: new File([new Uint8Array([0xff, 0xfe, 0x41])], 'broken.md'),
        relativePath: 'Nested/broken.md',
      },
      { file: new File(['valid'], 'broken.md'), relativePath: 'Nested/broken.md' },
      { file: new File(['ok'], 'ok.md'), relativePath: 'ok.md' },
    ], 'Documents');
    expect((harness.dependencies.createNoteDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['Documents/Nested/broken.md', 'Documents/ok.md']);
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.details).toContain('Пропущено: Documents/Nested/broken.md — не є коректним UTF-8');
    expect(report.details).toContain('Імпортовано: Documents/Nested/broken.md');
    expect(report.details).toContain('Імпортовано: Documents/ok.md');
  });

  it('.md collision skip/keep-both/replace use note paths and replace carries the CAS version', async () => {
    const nodes = [existingNode('Documents/Note.md', 'note')];
    const skip = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('skip'),
    });
    await skip.controller.importBinaryDocument(new File(['new'], 'Note.md'));
    expect(skip.dependencies.createNoteDocument).not.toHaveBeenCalled();
    expect(skip.dependencies.replaceWorkspaceNote).not.toHaveBeenCalled();

    const keep = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('keep-both'),
    });
    await keep.controller.importBinaryDocument(new File(['new'], 'Note.md'));
    expect(keep.dependencies.createNoteDocument).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'Documents/Note (2).md', content: 'new' }),
      'Documents/Note (2).md',
    );

    const replace = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('replace'),
    });
    await replace.controller.importBinaryDocument(new File(['new'], 'Note.md'));
    expect(replace.dependencies.replaceWorkspaceNote).toHaveBeenCalledWith(
      'local-workspace',
      'Documents/Note.md',
      'new',
      { updatedAt: 1, baseSha: 'base-sha', syncState: 'clean', path: 'Documents/Note.md' },
    );
    expect(replace.dependencies.onNoteImported).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'note-1', content: 'new' }), undefined,
    );
    expect(replace.dependencies.openTab).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'note:note-1', documentType: 'note' }),
    );
  });

  it('explicit .md replace may convert a legacy binary, but dirty binary replace is unavailable', async () => {
    const nodes = [existingNode('Documents/Legacy.md', 'binary')];
    const replace = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn().mockResolvedValue('replace'),
      replaceWorkspaceNote: vi.fn().mockResolvedValue({
        note: {
          id: 'note-new', repositoryId: 'local-workspace', title: 'Legacy',
          path: 'Documents/Legacy.md', content: 'new', syncState: 'dirty',
          createdAt: 1, updatedAt: 2,
        },
        replacedBinaryId: 'binary-1',
      }),
    });
    await replace.controller.importBinaryDocument(new File(['new'], 'Legacy.md'));
    const choice = (replace.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(choice.details).toContain('явна заміна перетворить його на нотатку');
    expect(replace.dependencies.onNoteImported).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'note-new' }), 'binary-1',
    );

    const dirty = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue([{ ...nodes[0], documentDirty: true }]),
      requestChoice: vi.fn().mockResolvedValue('keep-both'),
    });
    await dirty.controller.importBinaryDocument(new File(['new'], 'Legacy.md'));
    const dirtyChoice = (dirty.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(dirtyChoice.details).toContain('незбереженими змінами');
    expect(dirtyChoice.choices.map((item: { id: string }) => item.id)).not.toContain('replace');
    expect(dirty.dependencies.replaceWorkspaceNote).not.toHaveBeenCalled();
  });

  it('non-Markdown import still cannot replace a note', async () => {
    const harness = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue([existingNode('Documents/Report.docx', 'note')]),
      canImport: vi.fn(() => true),
      requestChoice: vi.fn().mockResolvedValue('keep-both'),
    });
    await harness.controller.importExternalFiles([
      { file: new File(['x'], 'Report.docx'), relativePath: 'Report.docx' },
    ], 'Documents');
    const choice = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(choice.choices.map((item: { id: string }) => item.id)).not.toContain('replace');
    expect(harness.dependencies.replaceWorkspaceFile).not.toHaveBeenCalled();
  });

  it('keep-both skips blocked and whole-name collisions without creating parent folders', async () => {
    const nodes = [
      existingNode('Documents/blocker'),
      existingNode('Documents/Nested/.gitignore'),
    ];
    const harness = createHarness({
      listWorkspaceNodes: vi.fn().mockResolvedValue(nodes),
      requestChoice: vi.fn()
        .mockResolvedValueOnce('keep-both')
        .mockResolvedValueOnce('ok'),
    });
    await harness.controller.importExternalFiles([
      { file: new File(['a'], 'inside.txt'), relativePath: 'blocker/inside.txt' },
      { file: new File(['b'], '.gitignore'), relativePath: 'Nested/.gitignore' },
    ], 'Documents');

    expect(harness.dependencies.createFolder).not.toHaveBeenCalled();
    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.details).toContain(
      'Пропущено: Documents/blocker/inside.txt — шлях блокує файл «Documents/blocker»',
    );
    expect(report.details).toContain('Пропущено: Documents/Nested/.gitignore');
    expect(report.details).not.toContain('Не вдалося');
  });

  const sizedFile = (name: string, size: number) => {
    const file = new File(['x'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: size });
    return file;
  };

  it('GitHub import: blocked file is skipped by name, warning file imports only on explicit choice', async () => {
    const harness = createHarness({
      getContext: vi.fn(() => githubContext),
      requestChoice: vi.fn()
        .mockResolvedValueOnce('import-warning')
        .mockResolvedValueOnce('ok'),
    });
    await harness.controller.importExternalFiles([
      { file: sizedFile('small.pdf', 10), relativePath: 'small.pdf' },
      { file: sizedFile('large.pdf', GITHUB_FILE_SIZE_WARNING_BYTES + 1), relativePath: 'Nested/large.pdf' },
      { file: sizedFile('huge.pdf', GITHUB_FILE_SIZE_MAX_BYTES + 1), relativePath: 'Blocked/huge.pdf' },
    ], '');
    const choice = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(choice.title).toBe('Великі файли для GitHub');
    expect(choice.details).toContain('Blocked/huge.pdf');
    expect(choice.details).toContain('100 MiB');
    expect(choice.details).toContain('Nested/large.pdf');
    expect(choice.details).toContain('50 MiB');
    const created = (harness.dependencies.createBinaryDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1]);
    expect(created).toEqual(['small.pdf', 'Nested/large.pdf']);
    expect(harness.dependencies.createFolder).toHaveBeenCalledWith('owner/repo', '', 'Nested');
    expect(harness.dependencies.createFolder).not.toHaveBeenCalledWith('owner/repo', '', 'Blocked');
    const report = (harness.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    expect(report.details).toContain('Пропущено: Blocked/huge.pdf — перевищує ліміт GitHub 100 MiB');
    expect(report.details).toContain('Імпортовано: Nested/large.pdf');
  });

  it('GitHub import: skip-large and cancel write nothing for large files; picker uses the same gate', async () => {
    const skipped = createHarness({
      getContext: vi.fn(() => githubContext),
      requestChoice: vi.fn()
        .mockResolvedValueOnce('skip-large')
        .mockResolvedValueOnce('ok'),
    });
    await skipped.controller.importExternalFiles([
      { file: sizedFile('large.pdf', GITHUB_FILE_SIZE_WARNING_BYTES + 1), relativePath: 'large.pdf' },
      { file: sizedFile('small.pdf', 10), relativePath: 'small.pdf' },
    ], '');
    expect((skipped.dependencies.createBinaryDocument as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[1])).toEqual(['small.pdf']);
    const skippedReport = (skipped.dependencies.requestChoice as ReturnType<typeof vi.fn>)
      .mock.calls.at(-1)![0];
    expect(skippedReport.details).toContain('Пропущено: large.pdf — пропущено за вибором');

    const cancelled = createHarness({
      getContext: vi.fn(() => githubContext),
      requestChoice: vi.fn().mockResolvedValue(null),
    });
    await cancelled.controller.importBinaryDocument(
      sizedFile('huge.pdf', GITHUB_FILE_SIZE_MAX_BYTES + 1),
    );
    expect(cancelled.dependencies.requestChoice).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Великі файли для GitHub' }),
    );
    expect(cancelled.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(cancelled.dependencies.createFolder).not.toHaveBeenCalled();
    expect(cancelled.dependencies.setStorageNotice).toHaveBeenCalledWith(
      'Імпорт скасовано. Жодного файла не створено.',
    );
  });

  it('local import has no GitHub size gate, and sensitive quarantine still runs first', async () => {
    const local = createHarness();
    await local.controller.importExternalFiles([
      { file: sizedFile('huge.pdf', GITHUB_FILE_SIZE_MAX_BYTES + 1), relativePath: 'huge.pdf' },
    ], 'Documents');
    expect(local.dependencies.createBinaryDocument).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'Documents/huge.pdf' }),
      'Documents/huge.pdf',
    );
    const localCalls = (local.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls;
    expect(localCalls).toHaveLength(1);
    expect(localCalls[0][0].title).toBe('Результат імпорту');

    const github = createHarness({
      getContext: vi.fn(() => githubContext),
      canImport: vi.fn(() => true),
      requestChoice: vi.fn()
        .mockResolvedValueOnce('skip')
        .mockResolvedValueOnce('skip-large')
        .mockResolvedValueOnce('ok'),
    });
    const secret = sizedFile('.env', GITHUB_FILE_SIZE_MAX_BYTES + 1);
    await github.controller.importExternalFiles([
      { file: secret, relativePath: '.env' },
      { file: sizedFile('large.pdf', GITHUB_FILE_SIZE_WARNING_BYTES + 1), relativePath: 'large.pdf' },
    ], '');
    const titles = (github.dependencies.requestChoice as ReturnType<typeof vi.fn>).mock.calls
      .map(call => call[0].title);
    expect(titles).toEqual(['Схоже на секрети', 'Великі файли для GitHub', 'Результат імпорту']);
    expect(github.dependencies.createBinaryDocument).not.toHaveBeenCalled();
  });

});
