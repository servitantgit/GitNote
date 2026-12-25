import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkingTreePanel } from './WorkingTreePanel';
import type { WorkingTreeChange } from '../../core/domain/working-tree';

const change: WorkingTreeChange = {
  id: 'change-1',
  documentId: 'bin-1',
  documentKind: 'binary',
  kind: 'modified',
  path: 'Звіт.xlsx',
};

describe('WorkingTreePanel unsaved binary documents', () => {
  afterEach(() => cleanup());
  it('never claims everything is saved while a viewer document is dirty', () => {
    const onSave = vi.fn();
    render(
      <WorkingTreePanel
        changes={[]}
        unsavedDocuments={[{ id: 'bin-1', path: 'Звіт.xlsx' }]}
        onSaveUnsavedDocument={onSave}
        changeCount={1}
      />,
    );
    expect(screen.queryByText('Усе збережено на GitHub')).toBeNull();
    expect(screen.getByText('Відкритий документ має незбережені зміни')).toBeTruthy();
    expect(screen.getByLabelText('Кількість змін: 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти на GitHub Звіт.xlsx' }));
    expect(onSave).toHaveBeenCalledWith('bin-1');
  });

  it('shows the row without double-counting a document already in changes', () => {
    render(
      <WorkingTreePanel
        changes={[change]}
        unsavedDocuments={[{ id: 'bin-1', path: 'Звіт.xlsx' }]}
        onSaveUnsavedDocument={vi.fn()}
        changeCount={1}
      />,
    );
    expect(screen.getByText('Відкритий документ має незбережені зміни')).toBeTruthy();
    expect(screen.getByLabelText('Кількість змін: 1')).toBeTruthy();
    expect(screen.queryByText('Усе збережено на GitHub')).toBeNull();
  });

  it('shows all-saved only when clean', () => {
    render(<WorkingTreePanel changes={[]} unsavedDocuments={[]} changeCount={0} />);
    expect(screen.getByText('Усе збережено на GitHub')).toBeTruthy();
  });
});
