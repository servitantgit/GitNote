import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, normalizePreferences, retainDevicePreferencesAfterLogout } from './preferences';

describe('preference defaults and migration', () => {
  it('defaults to tab indentation, spellcheck off and background search indexing on', () => {
    expect(DEFAULT_PREFERENCES).toMatchObject({
      tabWidth: 4,
      indentationStyle: 'tabs',
      spellcheck: false,
      backgroundSearchIndexing: true,
    });
  });

  it('fills new fields when loading preferences saved by an older version', () => {
    expect(normalizePreferences({
      theme: 'dark',
      density: 'compact',
      defaultMode: 'live',
      editorFontSize: 17,
      lineWrapping: false,
      lineNumbers: false,
      outlineOpenByDefault: true,
      minimapOpenByDefault: true,
      restoreTabs: false,
      rememberSidebarState: true,
      sidebarOpen: false,
    })).toEqual({
      theme: 'dark',
      density: 'compact',
      defaultMode: 'live',
      editorFontSize: 17,
      lineWrapping: false,
      lineNumbers: false,
      tabWidth: 4,
      indentationStyle: 'tabs',
      spellcheck: false,
      backgroundSearchIndexing: true,
      outlineOpenByDefault: true,
      minimapOpenByDefault: true,
      restoreTabs: false,
      rememberSidebarState: true,
      sidebarOpen: false,
      fileTreeSort: 'default',
    });
  });

  it('replaces invalid stored values instead of passing them to editors', () => {
    expect(normalizePreferences({
      theme: 'sepia',
      editorFontSize: 99,
      tabWidth: 7,
      indentationStyle: 'mixed',
      spellcheck: 'yes',
      backgroundSearchIndexing: 'no',
      unknownPreference: true,
    })).toEqual(DEFAULT_PREFERENCES);
  });
});

describe('logout preference retention', () => {
  it('preserves device presentation preferences and resets workspace tab restoration', () => {
    const preferences = {
      ...DEFAULT_PREFERENCES,
      theme: 'dark' as const,
      density: 'compact' as const,
      editorFontSize: 17,
      lineWrapping: false,
      lineNumbers: false,
      tabWidth: 2,
      indentationStyle: 'spaces' as const,
      spellcheck: true,
      backgroundSearchIndexing: false,
      outlineOpenByDefault: true,
      minimapOpenByDefault: true,
      restoreTabs: true,
      rememberSidebarState: true,
      sidebarOpen: false,
    };

    expect(retainDevicePreferencesAfterLogout(preferences)).toEqual({
      ...preferences,
      restoreTabs: false,
    });
  });

  it('does not mutate the stored preferences object', () => {
    const preferences = { ...DEFAULT_PREFERENCES, restoreTabs: true };

    const retained = retainDevicePreferencesAfterLogout(preferences);

    expect(preferences.restoreTabs).toBe(true);
    expect(retained).not.toBe(preferences);
    expect(retained.restoreTabs).toBe(false);
  });
});
