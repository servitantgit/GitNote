import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { searchWorkspaceDocuments } = vi.hoisted(() => ({
  searchWorkspaceDocuments: vi.fn(),
}));

vi.mock('./search-service', () => ({ searchWorkspaceDocuments }));

import { SearchDialog } from './SearchDialog';

function reportWithResult() {
  return {
    results: [{
      documentId: 'note-1',
      documentType: 'note' as const,
      title: 'Unique note',
      path: 'Unique note.md',
      format: 'markdown' as const,
      matchCount: 1,
      matchKind: 'exact' as const,
      matchRanges: [],
      snippet: 'unique phrase',
    }],
    scannedCount: 1,
    skipped: [{
      reason: 'unopened-office' as const,
      count: 2,
      examples: ['docs/report.xlsx'],
    }],
    skippedPdfCount: 0,
    errors: [],
  };
}

describe('SearchDialog', () => {
  beforeEach(() => {
    searchWorkspaceDocuments.mockReset();
    searchWorkspaceDocuments.mockResolvedValue(reportWithResult());
  });

  afterEach(() => cleanup());

  it('clears stale live results when the query shrinks to one character', async () => {
    render(
      <SearchDialog
        repositoryId="local-workspace"
        notes={[]}
        onClose={vi.fn()}
        onOpenResult={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Пошуковий запит');
    fireEvent.change(input, { target: { value: 'un' } });
    expect(await screen.findByText('Unique note')).toBeTruthy();
    expect(screen.getByText(/Вміст перевірено не для всіх файлів/)).toBeTruthy();
    expect(screen.getByText(/Office-файли з GitHub/)).toBeTruthy();
    expect(screen.getByText(/docs\/report\.xlsx/)).toBeTruthy();

    fireEvent.change(input, { target: { value: 'u' } });

    await waitFor(() => expect(screen.queryByText('Unique note')).toBeNull());
    expect(screen.getByText(/Для живого пошуку введіть щонайменше 2 символи/)).toBeTruthy();
  });

  it('still allows an explicit one-character search from the button', async () => {
    render(
      <SearchDialog
        repositoryId="local-workspace"
        notes={[]}
        onClose={vi.fn()}
        onOpenResult={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Пошуковий запит');
    fireEvent.change(input, { target: { value: 'u' } });
    fireEvent.click(screen.getByRole('button', { name: 'Знайти' }));

    expect(await screen.findByText('Unique note')).toBeTruthy();
    expect(searchWorkspaceDocuments).toHaveBeenCalledWith(
      'local-workspace', [], 'u', expect.any(Function), [], null, { forceRemoteRefresh: false },
    );
  });
});
