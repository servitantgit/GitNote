import type { EditorMode } from '../editor/types';

export type AppTheme = 'system' | 'light' | 'dark' | 'black';
export type UiDensity = 'comfortable' | 'compact';
export type IndentationStyle = 'tabs' | 'spaces';
export type FileTreeSort = 'default' | 'name' | 'type';

export interface AppPreferences {
  theme: AppTheme;
  density: UiDensity;
  defaultMode: EditorMode;
  editorFontSize: number;
  lineWrapping: boolean;
  lineNumbers: boolean;
  tabWidth: number;
  indentationStyle: IndentationStyle;
  spellcheck: boolean;
  backgroundSearchIndexing: boolean;
  outlineOpenByDefault: boolean;
  minimapOpenByDefault: boolean;
  restoreTabs: boolean;
  rememberSidebarState: boolean;
  sidebarOpen: boolean;
  fileTreeSort: FileTreeSort;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: 'system', density: 'comfortable', defaultMode: 'source', editorFontSize: 13,
  lineWrapping: true, lineNumbers: true, tabWidth: 4, indentationStyle: 'tabs',
  // Both editors currently disable spellcheck (CodeMirror's content default
  // and the plain-text textarea), so opting in is an explicit user choice.
  spellcheck: false,
  backgroundSearchIndexing: true,
  outlineOpenByDefault: false, minimapOpenByDefault: false,
  restoreTabs: true, rememberSidebarState: false, sidebarOpen: true, fileTreeSort: 'default',
};

const THEMES = new Set<AppTheme>(['system', 'light', 'dark', 'black']);
const DENSITIES = new Set<UiDensity>(['comfortable', 'compact']);
const MODES = new Set<EditorMode>(['source', 'live', 'preview']);
const TAB_WIDTHS = new Set([2, 3, 4, 8]);
const FILE_TREE_SORTS = new Set<FileTreeSort>(['default', 'name', 'type']);

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Fill preferences saved by older versions with current defaults and reject
 * values the settings UI cannot represent. Unknown fields are deliberately
 * dropped instead of being carried forever in the settings record.
 */
export function normalizePreferences(value: unknown): AppPreferences {
  const stored = value && typeof value === 'object' ? value as Partial<Record<keyof AppPreferences, unknown>> : {};
  return {
    theme: THEMES.has(stored.theme as AppTheme) ? stored.theme as AppTheme : DEFAULT_PREFERENCES.theme,
    density: DENSITIES.has(stored.density as UiDensity) ? stored.density as UiDensity : DEFAULT_PREFERENCES.density,
    defaultMode: MODES.has(stored.defaultMode as EditorMode) ? stored.defaultMode as EditorMode : DEFAULT_PREFERENCES.defaultMode,
    editorFontSize: Number.isInteger(stored.editorFontSize)
      && (stored.editorFontSize as number) >= 12
      && (stored.editorFontSize as number) <= 18
      ? stored.editorFontSize as number
      : DEFAULT_PREFERENCES.editorFontSize,
    lineWrapping: booleanOr(stored.lineWrapping, DEFAULT_PREFERENCES.lineWrapping),
    lineNumbers: booleanOr(stored.lineNumbers, DEFAULT_PREFERENCES.lineNumbers),
    tabWidth: TAB_WIDTHS.has(stored.tabWidth as number) ? stored.tabWidth as number : DEFAULT_PREFERENCES.tabWidth,
    indentationStyle: stored.indentationStyle === 'spaces' || stored.indentationStyle === 'tabs'
      ? stored.indentationStyle
      : DEFAULT_PREFERENCES.indentationStyle,
    spellcheck: booleanOr(stored.spellcheck, DEFAULT_PREFERENCES.spellcheck),
    backgroundSearchIndexing: booleanOr(
      stored.backgroundSearchIndexing,
      DEFAULT_PREFERENCES.backgroundSearchIndexing,
    ),
    outlineOpenByDefault: booleanOr(stored.outlineOpenByDefault, DEFAULT_PREFERENCES.outlineOpenByDefault),
    minimapOpenByDefault: booleanOr(stored.minimapOpenByDefault, DEFAULT_PREFERENCES.minimapOpenByDefault),
    restoreTabs: booleanOr(stored.restoreTabs, DEFAULT_PREFERENCES.restoreTabs),
    rememberSidebarState: booleanOr(stored.rememberSidebarState, DEFAULT_PREFERENCES.rememberSidebarState),
    sidebarOpen: booleanOr(stored.sidebarOpen, DEFAULT_PREFERENCES.sidebarOpen),
    fileTreeSort: FILE_TREE_SORTS.has(stored.fileTreeSort as FileTreeSort) ? stored.fileTreeSort as FileTreeSort : DEFAULT_PREFERENCES.fileTreeSort,
  };
}

/**
 * Keep presentation and editor preferences on this device, but never carry
 * repository tab restoration state into the next authenticated session.
 */
export function retainDevicePreferencesAfterLogout(value: AppPreferences): AppPreferences {
  return { ...normalizePreferences(value), restoreTabs: false };
}
