import type { WorkingTreeChange } from '../../core/domain/working-tree';

/** Human publish language: people publish changes, Git commits them. */
export function unpublishedChangesLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const noun = mod10 === 1 && mod100 !== 11 ? 'зміна'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'зміни' : 'змін';
  return `${count} ${noun} ще не опубліковано`;
}

/** Plain-Ukrainian consequence of discarding one unpublished change. */
export function discardChangeConfirmation(change: WorkingTreeChange): { title: string; message: string; details: string; confirmLabel: string } {
  const details = 'GitHub не змінюється: скасовується лише неопублікована локальна зміна. Скасувати це скасування не можна.';
  switch (change.kind) {
    case 'added':
      return {
        title: 'Скасувати додавання файлу?',
        message: `Файл «${change.path}» буде видалено з цього браузера. На GitHub його ще не було.`,
        details, confirmLabel: 'Видалити файл',
      };
    case 'deleted':
      return {
        title: 'Скасувати видалення файлу?',
        message: `Файл «${change.path}» повернеться таким, яким він є на GitHub.`,
        details, confirmLabel: 'Відновити файл',
      };
    case 'renamed':
      return {
        title: 'Скасувати перейменування?',
        message: change.modifiedAfterRename
          ? `Файл повернеться на шлях «${change.previousPath}», а його вміст — до версії на GitHub. Ваші правки цього файлу буде втрачено.`
          : `Файл повернеться на шлях «${change.previousPath}».`,
        details, confirmLabel: 'Повернути як було',
      };
    default:
      return {
        title: 'Скасувати зміни файлу?',
        message: `Вміст «${change.path}» повернеться до версії на GitHub. Ваші неопубліковані правки буде втрачено.`,
        details, confirmLabel: 'Повернути версію з GitHub',
      };
  }
}
