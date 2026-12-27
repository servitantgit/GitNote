import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { WorkspaceFileTree } from './WorkspaceFileTree';

afterEach(cleanup);

function node(path: string, kind: WorkspaceFileNode['kind']): WorkspaceFileNode {
  const separator = path.lastIndexOf('/');
  return {
    id: path,
    repositoryId: 'local-workspace',
    path,
    parentPath: separator < 0 ? '' : path.slice(0, separator),
    name: separator < 0 ? path : path.slice(separator + 1),
    kind,
    documentId: kind === 'file' ? `doc-${path}` : undefined,
    createdAt: 1,
    updatedAt: 1,
  };
}

const nodes = [
  node('Archive', 'folder'),
  node('Archive/2026', 'folder'),
  node('Projects', 'folder'),
  node('Projects/Sub', 'folder'),
  node('Projects/Sub/Deep', 'folder'),
  node('Projects/note.md', 'file'),
  node('root.md', 'file'),
];

function renderTree(overrides: Record<string, unknown> = {}) {
  const props = {
    nodes,
    selectedPath: '',
    activeDocumentId: null,
    onSelectFolder: vi.fn(),
    onOpenFile: vi.fn(),
    onRename: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    onMoveMany: vi.fn(),
    onDeleteMany: vi.fn(),
    sort: 'default' as const,
    onSortChange: vi.fn(),
  };
  render(<WorkspaceFileTree {...props} {...overrides} />);
  return props;
}

function openMoveDialog(itemName: string) {
  const trigger = screen.getByRole('button', { name: `Дії: ${itemName}` });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Перемістити…' }));
  return { trigger, dialog: screen.getByRole('dialog', { name: `Перемістити «${itemName}»` }) };
}

describe('WorkspaceFileTree actions menu and move dialog', () => {
  it('keeps the three-dot menu to actions only, without an embedded select or Close item', () => {
    renderTree();
    fireEvent.click(screen.getByRole('button', { name: 'Дії: root.md' }));

    const menu = screen.getByRole('menu', { name: 'Дії для root.md' });
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      'Перейменувати',
      'Копіювати як посилання',
      'Перемістити…',
      'Видалити',
    ]);
    expect(menu.querySelector('select')).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'Закрити' })).toBeNull();

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Копіювати як посилання');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Дії для root.md' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Дії: root.md' }));
  });

  it('moves a file through search, shows the final path and restores focus to the trigger', () => {
    const props = renderTree();
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    const { trigger, dialog } = openMoveDialog('note.md');

    expect(within(dialog).getByText(/Поточне розташування:/).textContent).toContain('Projects');
    const current = within(dialog).getByRole('button', { name: 'Projects. Поточна папка' });
    expect((current as HTMLButtonElement).disabled).toBe(true);
    const confirm = within(dialog).getByRole('button', { name: 'Перемістити' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    const search = within(dialog).getByLabelText('Пошук папки призначення');
    fireEvent.change(search, { target: { value: '2026' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(within(dialog).getByText('Archive/2026/note.md')).toBeTruthy();

    fireEvent.click(confirm);
    expect(props.onMove).toHaveBeenCalledWith(expect.objectContaining({ path: 'Projects/note.md' }), 'Archive/2026');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('disables a folder itself and its descendants, and Escape cancels without moving', () => {
    const props = renderTree();
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    const { trigger, dialog } = openMoveDialog('Sub');

    expect((within(dialog).getByRole('button', {
      name: 'Projects. Поточна папка',
    }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole('button', {
      name: 'Sub. Не можна перемістити папку в себе',
    }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole('button', {
      name: 'Deep. Не можна перемістити папку у власну підпапку',
    }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Корінь робочого простору' }));
    expect(within(dialog).getByText('Sub', { selector: 'code' })).toBeTruthy();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(props.onMove).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('marks the root as current for a root file and cancels from the backdrop', () => {
    const props = renderTree();
    const { dialog } = openMoveDialog('root.md');

    expect(within(dialog).getByText(/Поточне розташування:/).textContent).toContain('Корінь робочого простору');
    expect((within(dialog).getByRole('button', {
      name: 'Корінь робочого простору. Поточна папка',
    }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(within(dialog).getByText('Archive/root.md')).toBeTruthy();

    const backdrop = dialog.closest('.move-destination-backdrop');
    expect(backdrop).toBeTruthy();
    fireEvent.mouseDown(backdrop!);
    expect(props.onMove).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('WorkspaceFileTree selection and sorting', () => {
  it('selects multiple items with labeled controls and reports sort changes', () => {
    const props = renderTree();
    fireEvent.change(screen.getByLabelText('Сортування файлів'), { target: { value: 'type' } });
    expect(props.onSortChange).toHaveBeenCalledWith('type');
    fireEvent.click(screen.getByRole('button', { name: 'Вибрати' }));
    fireEvent.click(screen.getByLabelText('Вибрати root.md'));
    fireEvent.click(screen.getByLabelText('Вибрати Archive'));
    expect(screen.getByText('Вибрано: 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    expect(props.onDeleteMany).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ path: 'root.md' }), expect.objectContaining({ path: 'Archive' }),
    ]));
  });

  it('labels empty GitHub folders honestly: marker-backed vs browser-only', () => {
    renderTree({
      remoteWorkspace: true,
      nodes: [
        node('Kept', 'folder'),
        node('Kept/.gitkeep', 'file'),
        node('Phantom', 'folder'),
        node('Full', 'folder'),
        node('Full/note.md', 'file'),
      ],
    });
    expect(screen.getByText('порожня · GitHub')).toBeTruthy();
    expect(screen.getByText('лише в браузері')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '.gitkeep' })).toBeNull();
  });

});
