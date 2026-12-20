import type { WorkingTreeChange } from './working-tree';

function parentFolder(path: string): string {
  const separator = path.lastIndexOf('/');
  return separator < 0 ? '' : path.slice(0, separator);
}

function folderLabel(path: string): string {
  const folder = parentFolder(path);
  return folder ? `папки «${folder}»` : 'кореневої папки';
}

function fileCount(count: number): string {
  const word = count === 1 ? 'файл' : count >= 2 && count <= 4 ? 'файли' : 'файлів';
  return `${count} ${word}`;
}

function groupedByFolder(changes: WorkingTreeChange[]): Map<string, WorkingTreeChange[]> {
  const groups = new Map<string, WorkingTreeChange[]>();
  for (const change of changes) {
    const folder = parentFolder(change.path);
    groups.set(folder, [...(groups.get(folder) ?? []), change]);
  }
  return groups;
}

function describeGrouped(
  changes: WorkingTreeChange[],
  verb: 'Оновлено' | 'Додано' | 'Видалено',
  preposition: 'у' | 'до',
): string[] {
  return [...groupedByFolder(changes)].sort(([a], [b]) => a.localeCompare(b)).map(([folder, items]) => {
    if (items.length === 1) {
      const action = verb === 'Додано' ? 'Додано файл' : verb === 'Видалено' ? 'Видалено файл' : 'Оновлено файл';
      return `${action} «${items[0].path}»`;
    }
    return `${verb} ${fileCount(items.length)} ${preposition} ${folder ? `папці «${folder}»` : 'кореневій папці'}`;
  });
}

/** Builds an editable, human-readable default message from the actual Working Tree operations. */
export function generateWorkingTreeCommitMessage(changes: WorkingTreeChange[]): string {
  if (!changes.length) return 'Оновлення робочого дерева';

  const added = changes.filter(change => change.kind === 'added');
  const modified = changes.filter(change => change.kind === 'modified');
  const deleted = changes.filter(change => change.kind === 'deleted');
  const renamed = changes.filter(change => change.kind === 'renamed');
  const descriptions = [
    ...describeGrouped(added, 'Додано', 'до'),
    ...describeGrouped(modified, 'Оновлено', 'у'),
    ...describeGrouped(deleted, 'Видалено', 'у'),
    ...renamed
      .slice()
      .sort((a, b) => a.path.localeCompare(b.path))
      .map(change => `Переміщено файл «${change.previousPath ?? 'невідомий шлях'}» до «${change.path}»`),
  ];
  return descriptions.join('; ');
}
