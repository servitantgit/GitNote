import { LanguageDescription, type LanguageSupport } from '@codemirror/language';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { marked, type Tokens } from 'marked';
import { codeLanguages } from './code-languages';
import { findTaskMarkers } from './task-markers';
import { parseGitNoteImageTitle } from './image-interactions';
import { rewriteLegacyWikiLinksForPreview } from './legacy-markdown-links';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]!);
}

/**
 * Normalize a remote image target and reject unsafe protocols, invalid hosts,
 * and credential-bearing URLs. HTTP(S) images are loaded without a Referer.
 */
export function normalizeExternalImageUrl(target: string): string | null {
  const candidate = target.startsWith('//') ? 'https:' + target : target;
  if (!/^https?:\/\//i.test(candidate)) return null;
  try {
    const url = new URL(candidate);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') ||
      !url.hostname || url.username || url.password) return null;
    return candidate;
  } catch {
    return null;
  }
}

function languageForInfo(info: string | undefined) {
  const tag = info?.trim().split(/\s+/, 1)[0];
  return tag ? LanguageDescription.matchLanguageName(codeLanguages, tag) : undefined;
}

function highlightCode(source: string, support: LanguageSupport): string {
  const tree = support.language.parser.parse(source);
  const chunks: string[] = [];
  let position = 0;

  highlightTree(tree, classHighlighter, (from, to, classes) => {
    if (from > position) chunks.push(escapeHtml(source.slice(position, from)));
    chunks.push('<span class="' + classes + '">' + escapeHtml(source.slice(from, to)) + '</span>');
    position = to;
  });

  if (position < source.length) chunks.push(escapeHtml(source.slice(position)));
  return chunks.join('');
}

/**
 * Render Markdown with Lezer highlighting for the language fences registered
 * by the Markdown source editor. Unknown languages remain ordinary code.
 */
export async function renderMarkdown(
  content: string,
  resolveAttachment?: (id: string) => Promise<Blob>,
  onAttachmentUrl?: (placeholder: string, objectUrl: string) => void,
  resolveWorkspaceImage?: (target: string) => Promise<Blob | null>,
  resolveWorkspaceWikiLink?: (target: string) => string | null,
): Promise<string> {
  const renderedContent = resolveWorkspaceWikiLink
    ? rewriteLegacyWikiLinksForPreview(content, resolveWorkspaceWikiLink)
    : content;
  const tokens = marked.lexer(renderedContent, { gfm: true });
  const pending = new Map<string, Promise<LanguageSupport>>();
  const attachmentTokens: Array<{ token: Tokens.Image; id: string }> = [];
  const workspaceImageTokens: Array<{ token: Tokens.Image; target: string }> = [];
  const attachmentResolver = resolveAttachment;
  const workspaceImageResolver = resolveWorkspaceImage;
  const registerAttachmentUrl = onAttachmentUrl;

  if (registerAttachmentUrl) {
    marked.walkTokens(tokens, token => {
      if (token.type !== 'image') return;
      const imageToken = token as Tokens.Image;
      const attachmentMatch = /^attachment:([a-f0-9-]{36})$/i.exec(imageToken.href);
      if (attachmentMatch && attachmentResolver) {
        attachmentTokens.push({ token: imageToken, id: attachmentMatch[1] });
        return;
      }
      const target = imageToken.href.trim();
      const isLocalPath = Boolean(target) && !target.startsWith('#') &&
        !target.startsWith('//') && !/^[a-z][a-z0-9+.-]*:/i.test(target);
      if (isLocalPath && workspaceImageResolver) workspaceImageTokens.push({ token: imageToken, target });
    });

    await Promise.all([
      ...attachmentTokens.map(async ({ token, id }, index) => {
        try {
          const blob = await attachmentResolver!(id);
          const objectUrl = URL.createObjectURL(blob);
          const placeholder = `https://gitnote.invalid/attachment/${index}`;
          token.href = placeholder;
          registerAttachmentUrl(placeholder, objectUrl);
        } catch {
          token.href = '';
          token.text = token.text || 'Вкладення не знайдено';
        }
      }),
      ...workspaceImageTokens.map(async ({ token, target }, index) => {
        try {
          const blob = await workspaceImageResolver!(target);
          if (!blob) throw new Error('Workspace image not found');
          const objectUrl = URL.createObjectURL(blob);
          const placeholder = `https://gitnote.invalid/workspace-image/${index}`;
          token.href = placeholder;
          registerAttachmentUrl(placeholder, objectUrl);
        } catch {
          token.href = '';
          token.text = token.text || 'Зображення не знайдено';
        }
      }),
    ]);
  }

  marked.walkTokens(tokens, token => {
    if (token.type !== 'code') return;
    const language = languageForInfo(token.lang);
    if (language && !pending.has(language.name)) {
      pending.set(language.name, language.load());
    }
  });

  const loaded = new Map<string, LanguageSupport>();
  await Promise.all([...pending].map(async ([name, promise]) => {
    try {
      loaded.set(name, await promise);
    } catch {
      // Keep Preview available as plain code if an optional language chunk fails.
    }
  }));

  const renderer = new marked.Renderer();
  const renderImage = renderer.image.bind(renderer);
  let imageIndex = 0;
  renderer.image = image => {
    const index = imageIndex++;
    const metadata = parseGitNoteImageTitle(image.title);
    const externalTarget = image.href.startsWith('//') ||
      (/^[a-z][a-z0-9+.-]*:/i.test(image.href) && !/^attachment:/i.test(image.href));
    const safeExternalUrl = externalTarget ? normalizeExternalImageUrl(image.href) : null;
    if (externalTarget && !safeExternalUrl) {
      const label = 'Зовнішнє зображення заблоковано';
      return '<span class="markdown-image-blocked" role="img" aria-label="' +
        label + ': ' + escapeHtml(image.text) + '">' + label + '</span>';
    }
    const renderedImage = renderImage({
      ...image,
      ...(safeExternalUrl ? { href: safeExternalUrl } : {}),
      title: metadata.title,
    });
    const referrerProtectedImage = safeExternalUrl
      ? renderedImage.replace('<img ', '<img referrerpolicy="no-referrer" ')
      : renderedImage;
    const widthStyle = metadata.width === null ? '' : ' style="width:' + metadata.width + 'px;height:auto;max-width:100%"';
    const indexedImage = referrerProtectedImage.replace('<img ', '<img data-gitnote-image-index="' + index + '"' + widthStyle + ' ');
    return '<span class="markdown-image-wrap" data-gitnote-image-index="' + index + '">' +
      indexedImage +
      '<span class="markdown-image-resize-handle" aria-hidden="true"></span>' +
      '<span class="markdown-image-size-badge" aria-hidden="true"></span>' +
      '</span>';
  };
  const taskMarkers = findTaskMarkers(content);
  let taskIndex = 0;
  const renderListItem = renderer.listitem.bind(renderer);
  renderer.listitem = item => {
    const html = renderListItem(item);
    if (!item.task) return html;
    const index = taskIndex++;
    if (!taskMarkers[index]) return html;
    return html.replace(/<input\b[^>]*>/, input => input
      .replace(/\sdisabled(?:=(?:"[^"]*"|'[^']*'))?/, '')
      .replace('<input', '<input data-task-index="' + index + '" aria-label="Завдання ' + (index + 1) + '"'));
  };
  renderer.code = ({ text, lang }) => {
    const language = languageForInfo(lang);
    const support = language ? loaded.get(language.name) : undefined;
    const code = support ? highlightCode(text, support) : escapeHtml(text);
    const languageClass = lang ? ' class="language-' + escapeHtml(lang) + '"' : '';
    return '<pre><code' + languageClass + '>' + code + '</code></pre>\n';
  };

  return marked.parser(tokens, { gfm: true, renderer }) as string;
}
