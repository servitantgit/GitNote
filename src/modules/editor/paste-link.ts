const URL_PATTERN = /^https?:\/\/\S+$/i;

/**
 * A URL pasted over selected text becomes a Markdown link: [text](url).
 * Returns the text to insert, or null for a normal paste.
 * Ported from MD-Editor's paste-link.js.
 */
export function linkFromPaste(selection: string, clipboardText: string, inCode = false): string | null {
  if (inCode) return null;
  const url = clipboardText.trim();
  if (!selection.trim() || /[\r\n]/.test(selection) || /[[\]]/.test(selection)) return null;
  if (!URL_PATTERN.test(url) || URL_PATTERN.test(selection.trim())) return null;
  if (/[<>]/.test(url)) return null;
  const target = /[()]/.test(url) ? `<${url}>` : url;
  return `[${selection}](${target})`;
}

/** Whether the offset lies inside a fenced code block or an inline code span. */
export function isInsideCode(text: string, offset: number): boolean {
  const lines = text.slice(0, offset).split('\n');
  let fence: string | null = null;
  for (const line of lines.slice(0, -1)) {
    const match = /^\s*(```+|~~~+)/.exec(line);
    if (!match) continue;
    if (fence === null) fence = match[1][0];
    else if (match[1][0] === fence) fence = null;
  }
  if (fence !== null) return true;
  const currentLine = lines[lines.length - 1];
  const backticks = currentLine.match(/`+/g) ?? [];
  return backticks.length % 2 === 1;
}
