import { describe, expect, it } from 'vitest';
import {
  chooseLocalWorkspace,
  clearLocalWorkspaceChoice,
  hasChosenLocalWorkspace,
  LOCAL_WORKSPACE_SESSION_KEY,
} from './entry-choice';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe('signed-out entry choice', () => {
  it('starts unchosen, remembers an explicit local choice for the session, and clears it on logout/dead token', () => {
    const storage = memoryStorage();
    expect(hasChosenLocalWorkspace(storage)).toBe(false);
    chooseLocalWorkspace(storage);
    expect(storage.getItem(LOCAL_WORKSPACE_SESSION_KEY)).toBe('true');
    expect(hasChosenLocalWorkspace(storage)).toBe(true);
    clearLocalWorkspaceChoice(storage);
    expect(hasChosenLocalWorkspace(storage)).toBe(false);
  });

  it('treats unavailable or throwing session storage as no remembered choice', () => {
    const throwing = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(hasChosenLocalWorkspace(null)).toBe(false);
    expect(hasChosenLocalWorkspace(throwing)).toBe(false);
    expect(() => chooseLocalWorkspace(throwing)).not.toThrow();
    expect(() => clearLocalWorkspaceChoice(throwing)).not.toThrow();
  });
});
