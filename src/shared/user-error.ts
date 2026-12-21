/**
 * Last line of defence between raw library/network errors and the user.
 * Known English messages become actionable Ukrainian; unknown messages
 * without Cyrillic are replaced by a generic Ukrainian fallback instead of
 * leaking implementation English into the UI.
 */
export function humanizeUserErrorMessage(message: string | null): string | null {
  if (!message) return message;
  const text = message.trim();
  if (!text) return message;

  // Structured diagnostics are meant to be copied verbatim (e.g. the
  // missing-link alert: repository:/branch:/sourceNote:/resolvedPath:).
  // Never replace them with a generic fallback, even though their field
  // names are English.
  const structuredLines = text.split('\n')
    .filter(line => /^[A-Za-z][\w-]*:\s+\S/.test(line.trim()));
  if (structuredLines.length >= 2
    || /^(?:repository|branch|sourceNote|resolvedPath|remoteFile|diagnostic):/im.test(text)) {
    return message;
  }

  const pathExists = text.match(/^(?:Path already exists|Remote file path already exists locally):\s*(.+)$/i);
  if (pathExists) {
    return `Файл або папка «${pathExists[1]}» уже існує. Оберіть іншу назву.`;
  }
  if (/non-empty path segment/i.test(text)) {
    return 'Назва не може бути порожньою і не може містити символи / або \\. Приберіть їх і спробуйте ще раз.';
  }
  if (/relative segments/i.test(text)) {
    return 'Шлях не може містити «.» або «..». Перевірте назву і спробуйте ще раз.';
  }
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(text)) {
    return 'Не вдалося зв’язатися з сервером. Перевірте інтернет і спробуйте ще раз.';
  }
  if (/bad credentials/i.test(text)) {
    return 'Сесія GitHub більше не дійсна. Увійдіть через GitHub ще раз.';
  }
  // Already Ukrainian (or contains a Ukrainian explanation): keep as is.
  if (/[Ѐ-ӿ]/.test(text)) return message;
  return 'Щось пішло не так. Спробуйте ще раз; якщо повторюється — перезавантажте сторінку.';
}
