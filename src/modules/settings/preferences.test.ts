import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, retainDevicePreferencesAfterLogout } from './preferences';

describe('logout preference retention', () => {
  it('preserves device presentation preferences and resets workspace tab restoration', () => {
    const preferences = {
      ...DEFAULT_PREFERENCES,
      theme: 'dark' as const,
      density: 'compact' as const,
      editorFontSize: 17,
      lineWrapping: false,
      lineNumbers: false,
      outlineOpenByDefault: true,
      minimapOpenByDefault: true,
      restoreTabs: true,
      rememberSidebarState: true,
      sidebarOpen: false,
    };

    expect(retainDevicePreferencesAfterLogout(preferences)).toEqual({
      ...preferences,
      restoreTabs: DEFAULT_PREFERENCES.restoreTabs,
    });
  });

  it('does not mutate the stored preferences object', () => {
    const preferences = { ...DEFAULT_PREFERENCES, restoreTabs: true };

    const retained = retainDevicePreferencesAfterLogout(preferences);

    expect(preferences.restoreTabs).toBe(true);
    expect(retained).not.toBe(preferences);
    expect(retained.restoreTabs).toBe(DEFAULT_PREFERENCES.restoreTabs);
  });
});
