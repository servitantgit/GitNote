import { describe, expect, it, vi } from 'vitest';
import { documentVersionOf, StaleDocumentWriteError, type BinaryDocumentRecord } from '../../core/domain/document-source';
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
    createFolder: vi.fn().mockResolvedValue(undefined),
    setStorageNotice: vi.fn(),
    readBinaryDocument: vi.fn().mockResolvedValue(binaryDocument),
    writeBinaryDocument: vi.fn().mockResolvedValue(undefined),
    removeWorkspaceFile: vi.fn().mockResolvedValue(undefined),
    removeBinaryDocument: vi.fn().mockResolvedValue(undefined),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    openTab: vi.fn(),
    closeTab: vi.fn(),
    persistWorkspace: vi.fn(),
    setBinaryDocuments: vi.fn(),
    setBinaryUiState: vi.fn(),
    setStorageError: vi.fn(),
    ...overrides,
    requestPrompt: overrides.requestPrompt ?? vi.fn().mockResolvedValue('Без назви'),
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
    const harness = createHarness({ requestPrompt: vi.fn().mockResolvedValue('Quarterly report') });
    await harness.controller.createOfficeDocument('docx');

    expect(harness.dependencies.requestPrompt).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Створити файл',
      label: 'Назва файлу (.docx)',
      details: 'Розташування: Documents',
    }));
    expect(harness.dependencies.createBinaryDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Quarterly report.docx', path: 'Documents/Quarterly report.docx' }),
      'Documents/Quarterly report.docx',
    );
  });

  it('rejects an Office filename that already exists instead of silently generating another name', async () => {
    const harness = createHarness({
      listFolder: vi.fn().mockResolvedValue([{ name: 'Без назви.docx' }]),
    });
    await harness.controller.createOfficeDocument('docx');

    expect(harness.dependencies.createBinaryDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith('Файл «Без назви.docx» уже існує в цій папці.');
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
    expect(harness.dependencies.createBinaryDocument).toHaveBeenCalledTimes(2);
    expect(harness.dependencies.setStorageNotice).toHaveBeenCalledWith(expect.stringContaining('Імпортовано файлів: 2'));
    expect(harness.dependencies.setStorageNotice).toHaveBeenCalledWith(expect.stringContaining('Пропущено: 1'));
  });
});
