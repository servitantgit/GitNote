import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { autocompletion } from '@codemirror/autocomplete';
import { codeLanguages } from './code-languages';
import { redo, undo } from '@codemirror/commands';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import { keymap } from '@codemirror/view';
import { EditorView, lineNumbers as lineNumbersExtension } from '@codemirror/view';
import type { SearchMatchRange } from '../search/search-query';
import { searchHighlightExtension, setSearchHighlights } from './search-highlight';
import DOMPurify from 'dompurify';
import {
  Bold, Italic, Strikethrough, Code2, Link2, Heading1, Heading2,
  List, ListOrdered, Quote, Minus, Undo2, Redo2, Map as MapIcon, ListTree, ImagePlus, Search,
} from 'lucide-react';
import { openSearchPanel, searchKeymap } from '@codemirror/search';
import type { EditorMode } from './types';
import type { IndentationStyle } from '../settings/preferences';
import { createLink, prefixLines, toggleHeading, wrapSelection } from './markdown-commands';
import { isInsideCode } from './paste-link';
import { resolvePasteInsertion } from './paste-html';
import { createScrollCoordinator } from './navigation/scroll-coordinator';
import {
  createCodeMirrorScrollSurface,
  createPreviewScrollSurface,
  type DocumentScrollPosition,
} from './navigation/scroll-position';
import { Minimap } from './Minimap';
import { Outline } from './Outline';
import { Backlinks } from './Backlinks';
import type { BacklinkItem } from './backlinks';
import { createWorkspaceLinkCompletionSource, type WorkspaceLinkTarget } from './wiki-links';
import { resolveLegacyWikiLinkTarget } from './legacy-markdown-links';
import { renderMarkdown } from './markdown-preview';
import { findTaskMarkers } from './task-markers';
import { createImageWidthChange, findMarkdownImageRanges } from './image-interactions';
import './editor.css';

interface Props {
  documentId: string;
  editorStates: Map<string, EditorState>;
  scrollPosition?: DocumentScrollPosition;
  onScrollPositionChange: (documentId: string, position: DocumentScrollPosition) => void;
  mode: EditorMode;
  onModeChange: (mode: EditorMode) => void;
  content: string;
  onContentChange: (value: string) => void;
  onAddImage: (noteId: string, file: File) => Promise<string>;
  resolveAttachment: (noteId: string, attachmentId: string) => Promise<Blob>;
  notePath: string;
  resolveWorkspaceImage: (notePath: string, target: string) => Promise<Blob | null>;
  searchNavigation?: { id: number; documentId: string; ranges: SearchMatchRange[] };
  lineWrapping: boolean; lineNumbersEnabled: boolean; fontSize: number;
  tabWidth: number; indentationStyle: IndentationStyle; spellcheck: boolean;
  outlineOpenByDefault: boolean; minimapOpenByDefault: boolean;
  backlinks: BacklinkItem[];
  onOpenBacklink: (documentId: string) => void;
  onOpenWorkspaceLink: (target: string) => boolean;
  linkSuggestions: WorkspaceLinkTarget[];
}

interface ScrollDebugHook {
  readCoordinatorPosition: () => DocumentScrollPosition;
  readSourcePosition: () => DocumentScrollPosition | null;
}

declare global {
  interface Window {
    __gitnoteScrollDebug?: ScrollDebugHook;
  }
}

function applyLinkCommand(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const target = window.prompt('Введіть адресу посилання', 'https://');
  if (target === null) {
    view.focus();
    return true;
  }
  const result = createLink(view.state.doc.toString(), { from, to }, target);
  if (!result) {
    window.alert('Адреса посилання порожня або використовує непідтримуваний протокол.');
    view.focus();
    return true;
  }
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: result.text },
    selection: { anchor: result.selection.from, head: result.selection.to },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

function applyInlineCommand(view: EditorView, before: string, after = before, placeholder = 'текст'): boolean {
  const { from, to } = view.state.selection.main;
  const result = wrapSelection(view.state.doc.toString(), { from, to }, before, after, placeholder);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: result.text },
    selection: { anchor: result.selection.from, head: result.selection.to },
    scrollIntoView: true,
  });
  return true;
}

const markdownKeymap = Prec.high(keymap.of([
  ...searchKeymap,
  { key: 'Mod-b', run: view => applyInlineCommand(view, '**') },
  { key: 'Mod-i', run: view => applyInlineCommand(view, '*') },
  { key: 'Mod-Shift-x', run: view => applyInlineCommand(view, '~~') },
  { key: 'Mod-k', run: view => applyLinkCommand(view) },
]));

const modes: { id: EditorMode; label: string }[] = [
  { id: 'source', label: 'Source' },
  { id: 'live', label: 'Live' },
  { id: 'preview', label: 'Preview' },
];

export function EditorWorkspace({
  documentId,
  editorStates,
  scrollPosition,
  onScrollPositionChange,
  mode,
  onModeChange,
  content,
  onContentChange,
  onAddImage,
  resolveAttachment,
  notePath,
  resolveWorkspaceImage,
  searchNavigation, lineWrapping, lineNumbersEnabled, fontSize, tabWidth, indentationStyle, spellcheck,
  outlineOpenByDefault, minimapOpenByDefault, backlinks, onOpenBacklink, onOpenWorkspaceLink, linkSuggestions,
}: Props) {
  const editorRef = useRef<EditorView | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const editorDocumentIdRef = useRef<string | null>(null);
  const lastAppliedSearchIdRef = useRef<number | null>(null);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [minimapOpen, setMinimapOpen] = useState(minimapOpenByDefault);
  const [outlineOpen, setOutlineOpen] = useState(outlineOpenByDefault);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [imageMenu, setImageMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  const linkSuggestionsRef = useRef(linkSuggestions);
  linkSuggestionsRef.current = linkSuggestions;
  const linkCompletion = useMemo(() => autocompletion({
    override: [createWorkspaceLinkCompletionSource(() => linkSuggestionsRef.current)],
    maxRenderedOptions: 8,
  }), []);
  const wrappingCompartment = useMemo(() => new Compartment(), []);
  const gutterCompartment = useMemo(() => new Compartment(), []);
  const indentationCompartment = useMemo(() => new Compartment(), []);
  const spellcheckCompartment = useMemo(() => new Compartment(), []);
  const [rendered, setRendered] = useState<{ content: string; html: string } | null>(null);
  const previewRef = useRef<HTMLElement | null>(null);
  const sourceAttachmentRef = useRef<{ coordinator: ReturnType<typeof createScrollCoordinator>; view: EditorView; detach: () => void } | null>(null);
  const previewAttachmentRef = useRef<{ coordinator: ReturnType<typeof createScrollCoordinator>; element: HTMLElement; detach: () => void } | null>(null);
  const positionChangeRef = useRef(onScrollPositionChange);
  positionChangeRef.current = onScrollPositionChange;

  const coordinator = useMemo(
    () => createScrollCoordinator(
      scrollPosition ?? { line: 0, offset: 0 },
      position => positionChangeRef.current(documentId, position),
    ),
    [documentId],
  );

  useLayoutEffect(() => {
    if (!(import.meta as ImportMeta & { env: { DEV: boolean } }).env.DEV) return;
    const debugHook: ScrollDebugHook = {
      readCoordinatorPosition: () => coordinator.getPosition(),
      readSourcePosition: () => editorRef.current
        ? createCodeMirrorScrollSurface(editorRef.current).readPosition()
        : null,
    };
    window.__gitnoteScrollDebug = debugHook;
    return () => {
      if (window.__gitnoteScrollDebug === debugHook) {
        delete window.__gitnoteScrollDebug;
      }
    };
  }, [coordinator]);

  const attachSource = (view: EditorView) => {
    const current = sourceAttachmentRef.current;
    if (current?.coordinator === coordinator && current.view === view) return;
    current?.detach();
    sourceAttachmentRef.current = {
      coordinator,
      view,
      detach: (() => {
        return coordinator.register(createCodeMirrorScrollSurface(view));
      })(),
    };
  };

  const indentationExtension = useMemo(() => [
    EditorState.tabSize.of(tabWidth),
    indentUnit.of(indentationStyle === 'tabs' ? '\t' : ' '.repeat(tabWidth)),
  ], [tabWidth, indentationStyle]);
  const spellcheckExtension = useMemo(() => EditorView.contentAttributes.of({
    spellcheck: spellcheck ? 'true' : 'false',
  }), [spellcheck]);
  const extensions = useMemo(() => [markdown({ codeLanguages }), markdownKeymap, searchHighlightExtension, linkCompletion,
    wrappingCompartment.of(lineWrapping ? EditorView.lineWrapping : []),
    gutterCompartment.of(lineNumbersEnabled ? lineNumbersExtension() : []),
    indentationCompartment.of(indentationExtension),
    spellcheckCompartment.of(spellcheckExtension),
  ], [wrappingCompartment, gutterCompartment, indentationCompartment, spellcheckCompartment, linkCompletion]);

  useEffect(() => { setOutlineOpen(outlineOpenByDefault); }, [outlineOpenByDefault]);
  useEffect(() => { setMinimapOpen(minimapOpenByDefault); }, [minimapOpenByDefault]);
  useEffect(() => {
    if (!editorView) return;
    editorView.dispatch({ effects: [
      wrappingCompartment.reconfigure(lineWrapping ? EditorView.lineWrapping : []),
      gutterCompartment.reconfigure(lineNumbersEnabled ? lineNumbersExtension() : []),
      indentationCompartment.reconfigure(indentationExtension),
      spellcheckCompartment.reconfigure(spellcheckExtension),
    ] });
  }, [
    editorView, lineWrapping, lineNumbersEnabled, indentationExtension, spellcheckExtension,
    wrappingCompartment, gutterCompartment, indentationCompartment, spellcheckCompartment,
  ]);

  useEffect(() => {
    if (!searchNavigation || searchNavigation.documentId !== documentId || !editorView ||
        editorDocumentIdRef.current !== documentId || lastAppliedSearchIdRef.current === searchNavigation.id) return;

    const ranges = searchNavigation.ranges.filter(range =>
      range.from >= 0 && range.to > range.from && range.to <= editorView.state.doc.length);
    lastAppliedSearchIdRef.current = searchNavigation.id;
    if (!ranges.length) return;

    const first = ranges[0];
    editorView.dispatch({
      effects: setSearchHighlights.of({ ranges, activeIndex: 0 }),
      selection: { anchor: first.from, head: first.to },
      scrollIntoView: true,
    });
    editorView.focus();
  }, [documentId, editorView, searchNavigation?.id]);
  useEffect(() => {
    let active = true;
    const objectUrls = new Set<string>();
    const placeholders = new Map<string, string>();
    if (mode !== 'preview' && mode !== 'live') {
      setRendered(null);
      return () => { active = false; };
    }
    void renderMarkdown(content, id => resolveAttachment(documentId, id), (placeholder, objectUrl) => {
      if (!active) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      objectUrls.add(objectUrl);
      placeholders.set(placeholder, objectUrl);
    }, target => resolveWorkspaceImage(notePath, target),
    target => resolveLegacyWikiLinkTarget(target, notePath, linkSuggestions)).then(html => {
      if (!active) return;
      let safeHtml = DOMPurify.sanitize(html, { ADD_ATTR: ['referrerpolicy'] });
      for (const [placeholder, objectUrl] of placeholders) safeHtml = safeHtml.replaceAll(placeholder, objectUrl);
      setRendered({ content, html: safeHtml });
    });
    return () => {
      active = false;
      for (const objectUrl of objectUrls) URL.revokeObjectURL(objectUrl);
    };
  }, [content, mode, documentId, notePath, resolveAttachment, resolveWorkspaceImage, linkSuggestions]);
  useEffect(() => {
    const preview = previewRef.current;
    if (!preview || rendered?.content !== content || (mode !== 'preview' && mode !== 'live')) return;

    const onContextMenu = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const wrapper = target.closest<HTMLElement>('.markdown-image-wrap');
      if (!wrapper) return;
      const index = Number(wrapper.dataset.gitnoteImageIndex);
      if (!Number.isInteger(index) || index < 0) return;
      event.preventDefault();
      setImageMenu({
        x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)),
        y: Math.max(8, Math.min(event.clientY, window.innerHeight - 190)),
        index,
      });
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches('.markdown-image-resize-handle') || event.button !== 0) return;
      const wrapper = target.closest<HTMLElement>('.markdown-image-wrap');
      const image = wrapper?.querySelector<HTMLImageElement>('img[data-gitnote-image-index]');
      const index = Number(wrapper?.dataset.gitnoteImageIndex);
      if (!wrapper || !image || !Number.isInteger(index) || index < 0) return;

      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startWidth = image.getBoundingClientRect().width;
      try { target.setPointerCapture(event.pointerId); } catch { /* pointer capture is not available in every test/browser */ }
      wrapper.classList.add('resizing');
      let finalWidth = Math.max(20, Math.round(startWidth));

      const onMove = (moveEvent: PointerEvent) => {
        finalWidth = Math.max(20, Math.min(4096, Math.round(startWidth + moveEvent.clientX - startX)));
        image.style.width = finalWidth + 'px';
        image.style.height = 'auto';
        const badge = wrapper.querySelector<HTMLElement>('.markdown-image-size-badge');
        if (badge) badge.textContent = finalWidth + 'px';
      };
      const finish = () => {
        target.removeEventListener('pointermove', onMove);
        target.removeEventListener('pointerup', finish);
        target.removeEventListener('pointercancel', finish);
        wrapper.classList.remove('resizing');
        const view = editorRef.current;
        if (!view || editorDocumentIdRef.current !== documentId) return;
        const change = createImageWidthChange(view.state.doc.toString(), index, finalWidth);
        if (change) {
          view.dispatch({ changes: change });
          view.focus();
        }
      };
      target.addEventListener('pointermove', onMove);
      target.addEventListener('pointerup', finish);
      target.addEventListener('pointercancel', finish);
    };

    preview.addEventListener('contextmenu', onContextMenu);
    preview.addEventListener('pointerdown', onPointerDown);
    return () => {
      preview.removeEventListener('contextmenu', onContextMenu);
      preview.removeEventListener('pointerdown', onPointerDown);
    };
  }, [documentId, mode, rendered?.content, content]);

  useEffect(() => {
    if (!imageMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('.markdown-image-context-menu')) return;
      setImageMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setImageMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [imageMenu]);

  const imageMenuRange = imageMenu ? findMarkdownImageRanges(content)[imageMenu.index] : undefined;
  const applyImageMenuChange = (change: { from: number; to: number; insert: string } | null) => {
    const view = editorRef.current;
    if (!view || editorDocumentIdRef.current !== documentId) {
      setImageMenu(null);
      return;
    }
    if (change) view.dispatch({ changes: change });
    view.focus();
    setImageMenu(null);
  };
  const copyImageMarkdown = () => {
    if (!imageMenuRange) return;
    const source = content.slice(imageMenuRange.from, imageMenuRange.to);
    void navigator.clipboard?.writeText(source).catch(() => undefined);
    setImageMenu(null);
  };
  const openImageFromMenu = () => {
    if (!imageMenu) return;
    const image = previewRef.current?.querySelector<HTMLImageElement>('.markdown-image-wrap[data-gitnote-image-index="' + imageMenu.index + '"] img');
    if (image?.src) window.open(image.currentSrc || image.src, '_blank', 'noopener');
    setImageMenu(null);
  };

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    const onWorkspaceLinkClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      if (onOpenWorkspaceLink(anchor.href)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    preview.addEventListener('click', onWorkspaceLinkClick);
    const onTaskChange = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || !target.matches('input[data-task-index]')) return;
      const index = Number(target.dataset.taskIndex);
      if (!Number.isInteger(index) || index < 0) return;
      const marker = findTaskMarkers(content)[index];
      if (!marker) return;
      const next = content.slice(0, marker.from) + (target.checked ? 'x' : ' ') + content.slice(marker.from + 1);
      if (next !== content) onContentChange(next);
    };
    preview.addEventListener('change', onTaskChange);
    return () => {
      preview.removeEventListener('click', onWorkspaceLinkClick);
      preview.removeEventListener('change', onTaskChange);
    };
  }, [content, onContentChange, onOpenWorkspaceLink]);

  const previewReady = rendered?.content === content;
  const wordCount = content.trim() ? content.trim().split(/\s+/u).length : 0;
  const lineCount = content.length ? content.split('\n').length : 1;

  useLayoutEffect(() => {
    if ((mode === 'preview' || mode === 'live') && previewReady) {
      const element = previewRef.current;
      const current = previewAttachmentRef.current;
      if (element && (current?.coordinator !== coordinator || current.element !== element)) {
        current?.detach();
        previewAttachmentRef.current = {
          coordinator,
          element,
          detach: coordinator.register(createPreviewScrollSurface(element, content)),
        };
      }
    }
    if (mode !== 'preview' && editorRef.current?.dom.isConnected) {
      attachSource(editorRef.current);
    }

    return () => {
      const source = sourceAttachmentRef.current;
      if (source?.coordinator === coordinator) {
        source.detach();
        sourceAttachmentRef.current = null;
      }
      const preview = previewAttachmentRef.current;
      if (preview?.coordinator === coordinator) {
        preview.detach();
        previewAttachmentRef.current = null;
      }
    };
  }, [coordinator, mode, mode === 'preview' || mode === 'live' ? content : null, previewReady]);

  // Surface listeners are detached by the effect above. Do not terminally destroy
  // this memoized coordinator here: React StrictMode replays effect cleanup/setup
  // with the same instance, which would otherwise leave it permanently disabled.

  const insertImages = async (files: File[]) => {
    const view = editorRef.current;
    if (!view || mode === 'preview') return;
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const attachmentId = await onAddImage(documentId, file);
        if (editorRef.current !== view || editorDocumentIdRef.current !== documentId) continue;
        const alt = file.name.replace(/\\/g, '\\\\').replace(/\]/g, '\\]').replace(/[\r\n]+/g, ' ');
        const markdownImage = '![' + alt + '](attachment:' + attachmentId + ')';
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: markdownImage },
          selection: { anchor: from + markdownImage.length },
          scrollIntoView: true,
        });
        view.focus();
      } catch {
        // The app shell reports storage errors; keep the editor usable.
      }
    }
  };

  useEffect(() => {
    const view = editorRef.current;
    if (!view) return;
    const onPaste = (event: ClipboardEvent) => {
      const pastedFiles = Array.from(event.clipboardData?.items ?? [])
        .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
        .map(item => item.getAsFile())
        .filter((file): file is File => Boolean(file));
      if (!pastedFiles.length) {
        const { from, to } = view.state.selection.main;
        const insert = resolvePasteInsertion({
          selection: view.state.sliceDoc(from, to),
          plainText: event.clipboardData?.getData('text/plain') ?? '',
          html: event.clipboardData?.getData('text/html') ?? '',
          inCode: isInsideCode(view.state.doc.toString(), from),
        });
        if (!insert) return;
        event.preventDefault();
        event.stopPropagation();
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          scrollIntoView: true,
        });
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void insertImages(pastedFiles);
    };
    const onDragOver = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      const droppedFiles = Array.from(event.dataTransfer?.files ?? []).filter(file => file.type.startsWith('image/'));
      if (!droppedFiles.length) return;
      event.preventDefault();
      event.stopPropagation();
      const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (position !== null) view.dispatch({ selection: { anchor: position } });
      void insertImages(droppedFiles);
    };
    view.dom.addEventListener('paste', onPaste, true);
    view.dom.addEventListener('dragover', onDragOver, true);
    view.dom.addEventListener('drop', onDrop, true);
    return () => {
      view.dom.removeEventListener('paste', onPaste, true);
      view.dom.removeEventListener('dragover', onDragOver, true);
      view.dom.removeEventListener('drop', onDrop, true);
    };
  }, [documentId, mode, onAddImage, editorView]);

  const applyEdit = (edit: (text: string, from: number, to: number) => { text: string; selection: { from: number; to: number } }) => {
    const view = editorRef.current;
    if (!view || mode === 'preview') return;
    const { from, to } = view.state.selection.main;
    const result = edit(view.state.doc.toString(), from, to);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: result.text },
      selection: { anchor: result.selection.from, head: result.selection.to },
      scrollIntoView: true,
    });
    view.focus();
  };
  const inline = (before: string, after = before, placeholder = 'текст') => {
    applyEdit((text, from, to) => wrapSelection(text, { from, to }, before, after, placeholder));
  };
  const linePrefix = (prefix: string) => applyEdit((text, from, to) => prefixLines(text, { from, to }, prefix));
  const heading = (level: number) => applyEdit((text, from, to) => toggleHeading(text, { from, to }, level));
  const insertRule = () => applyEdit((text, from, to) => {
    const prefix = from > 0 && text[from - 1] !== '\n' ? '\n' : '';
    const suffix = to < text.length && text[to] !== '\n' ? '\n' : '';
    const insertion = prefix + '\n---\n' + suffix;
    const next = text.slice(0, from) + insertion + text.slice(to);
    const position = from + prefix.length + 5;
    return { text: next, selection: { from: position, to: position } };
  });
  const runHistory = (command: typeof undo) => {
    const view = editorRef.current;
    if (view && mode !== 'preview') {
      command(view);
      view.focus();
    }
  };

  return (
    <div className="editor-frame" style={{ "--editor-font-size": `${fontSize}px` } as CSSProperties}>
      <div className="editor-toolbar">
        <div className="mode-switch" role="tablist" aria-label="Режим документа">
          {modes.map(item => (
            <button key={item.id} type="button" role="tab" aria-selected={mode === item.id}
              className={mode === item.id ? 'active' : ''} data-mode={item.id} onClick={() => onModeChange(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="editor-toolbar-actions">
          <button
            type="button"
            className={'outline-toggle' + (outlineOpen ? ' active' : '')}
            aria-label={outlineOpen ? 'Приховати зміст' : 'Показати зміст'}
            aria-pressed={outlineOpen}
            title="Структура документа"
            onClick={() => setOutlineOpen(open => !open)}
          >
            <ListTree size={15} />
          </button>
          <button
            type="button"
            className={'backlinks-toggle' + (backlinksOpen ? ' active' : '')}
            aria-label={backlinksOpen ? 'Приховати зворотні посилання' : 'Показати зворотні посилання'}
            aria-pressed={backlinksOpen}
            title="Зворотні посилання"
            onClick={() => setBacklinksOpen(open => !open)}
          >
            <Link2 size={15} />
          </button>
          <button
            type="button"
            className={'minimap-toggle' + (minimapOpen ? ' active' : '')}
            aria-label={minimapOpen ? 'Приховати мінімапу' : 'Показати мінімапу'}
            aria-pressed={minimapOpen}
            title="Мінімапа документа"
            onClick={() => setMinimapOpen(open => !open)}
          >
            <MapIcon size={15} />
          </button>
          {mode !== 'preview' && (
            <button type="button" className="search-toggle" aria-label="Панель локального пошуку та заміни"
              title="Знайти та замінити (Ctrl+F)" onClick={() => {
                const view = editorRef.current;
                if (view) openSearchPanel(view);
              }}>
              <Search size={15} />
            </button>
          )}
          <span className="editor-language">{mode === 'live' ? 'LIVE MARKDOWN' : 'MARKDOWN'}</span>
        </div>
      </div>

      {mode !== 'preview' && (
        <div className="format-toolbar" role="toolbar" aria-label="Форматування Markdown">
          <button type="button" aria-label="Скасувати" title="Скасувати (Ctrl+Z)" onClick={() => runHistory(undo)}><Undo2 size={16} /></button>
          <button type="button" aria-label="Повторити" title="Повторити (Ctrl+Y)" onClick={() => runHistory(redo)}><Redo2 size={16} /></button>
          <button type="button" aria-label="Вставити зображення" title="Додати зображення" onClick={() => imageInputRef.current?.click()}><ImagePlus size={16} /></button>
          <input ref={imageInputRef} type="file" accept="image/*" multiple aria-label="Вибрати зображення" hidden
            onChange={event => {
              const selectedFiles = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              void insertImages(selectedFiles);
            }} />
          <span className="toolbar-separator" />
          <button type="button" aria-label="Жирний" title="Жирний (Ctrl+B)" onClick={() => inline('**')}><Bold size={16} /></button>
          <button type="button" aria-label="Курсив" title="Курсив (Ctrl+I)" onClick={() => inline('*')}><Italic size={16} /></button>
          <button type="button" aria-label="Закреслений" title="Закреслений" onClick={() => inline('~~')}><Strikethrough size={16} /></button>
          <button type="button" aria-label="Вбудований код" title="Вбудований код" onClick={() => inline('`', '`', 'код')}><Code2 size={16} /></button>
          <button type="button" aria-label="Посилання" title="Посилання (Ctrl+K)" onClick={() => { const view = editorRef.current; if (view) applyLinkCommand(view); }}><Link2 size={16} /></button>
          <span className="toolbar-separator" />
          <button type="button" aria-label="Заголовок 1" title="Заголовок 1" onClick={() => heading(1)}><Heading1 size={17} /></button>
          <button type="button" aria-label="Заголовок 2" title="Заголовок 2" onClick={() => heading(2)}><Heading2 size={17} /></button>
          <button type="button" aria-label="Маркований список" title="Маркований список" onClick={() => linePrefix('- ')}><List size={16} /></button>
          <button type="button" aria-label="Нумерований список" title="Нумерований список" onClick={() => linePrefix('1. ')}><ListOrdered size={16} /></button>
          <button type="button" aria-label="Цитата" title="Цитата" onClick={() => linePrefix('> ')}><Quote size={16} /></button>
          <button type="button" aria-label="Горизонтальна лінія" title="Горизонтальна лінія" onClick={insertRule}><Minus size={16} /></button>
        </div>
      )}

      <div className={'editor-main' + (mode === 'live' ? ' live-mode' : '')}>
      <div className={'source-editor' + (mode === 'preview' ? ' source-editor-hidden' : '')}>
        <CodeMirror
          key={documentId}
          value={content}
          height="100%"
          extensions={extensions}
          indentWithTab
          editable
          onChange={value => {
            if (editorDocumentIdRef.current !== documentId) return;
            onContentChange(value);
          }}
          onUpdate={update => {
            if (editorDocumentIdRef.current !== documentId) return;
            editorStates.set(documentId, update.state);
          }}
          onCreateEditor={view => {
            editorDocumentIdRef.current = documentId;
            editorRef.current = view;
            setEditorView(view);
            const savedState = editorStates.get(documentId);
            if (savedState) view.setState(savedState);
            editorStates.set(documentId, view.state);
            attachSource(view);
          }}
          basicSetup={{
            lineNumbers: false,
            foldGutter: true,
            highlightActiveLine: true,
            highlightActiveLineGutter: true,
            bracketMatching: true,
            closeBrackets: true,
            autocompletion: false,
            indentOnInput: true,
          }}
          className="gitnotes-codemirror"
        />
      </div>
      <article
        key={documentId}
        ref={previewRef}
        className={'markdown-preview' + (mode === 'preview' ? ' reading-mode' : '')}
        hidden={mode !== 'preview' && mode !== 'live'}
        dangerouslySetInnerHTML={{ __html: previewReady ? rendered.html : '' }}
      />
      {imageMenu && imageMenuRange && (
        <div className="markdown-image-context-menu" role="menu" aria-label="Дії із зображенням"
          style={{ left: imageMenu.x, top: imageMenu.y }}>
          <button type="button" role="menuitem" onClick={copyImageMarkdown}>Копіювати Markdown</button>
          <button type="button" role="menuitem" onClick={openImageFromMenu}>Відкрити зображення</button>
          <button type="button" role="menuitem" onClick={() => applyImageMenuChange(createImageWidthChange(content, imageMenu.index, null))}>Скинути розмір</button>
          <button type="button" role="menuitem" className="danger" onClick={() => applyImageMenuChange({ from: imageMenuRange.from, to: imageMenuRange.to, insert: '' })}>Прибрати з нотатки</button>
        </div>
      )}
      {outlineOpen && <Outline content={content} coordinator={coordinator} />}
      {backlinksOpen && <Backlinks items={backlinks} onOpen={onOpenBacklink} />}
      {minimapOpen && (
        <Minimap
          view={editorView}
          content={content}
          mode={mode}
          previewRef={previewRef}
          coordinator={coordinator}
        />
      )}
      </div>
      <div className="editor-status">
        <span>{mode === 'preview' ? 'Режим читання' : mode === 'live' ? 'Редагування та попередній перегляд' : 'Вихідний Markdown'}</span>
        <span>{wordCount} слів · {lineCount} рядків · {content.length} символів</span>
      </div>
    </div>
  );
}
