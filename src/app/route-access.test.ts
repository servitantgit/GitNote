import { describe, expect, it } from 'vitest';
import {
  shouldRenderAuthenticatedWorkspace,
  shouldRenderEntryGate,
  shouldRenderWorkspace,
} from './route-access';

describe('workspace route', () => {
  it('shows the entry gate on a cold signed-out /app launch instead of local', () => {
    expect(shouldRenderWorkspace('/app', null, false)).toBe(false);
    expect(shouldRenderWorkspace('/app/', null, false)).toBe(false);
    expect(shouldRenderEntryGate('/app', null, false)).toBe(true);
    expect(shouldRenderEntryGate('/app/', null, false)).toBe(true);
    expect(shouldRenderAuthenticatedWorkspace('/app', null)).toBe(false);
  });

  it('mounts local only after an explicit signed-out choice in this session', () => {
    expect(shouldRenderWorkspace('/app', null, true)).toBe(true);
    expect(shouldRenderEntryGate('/app', null, true)).toBe(false);
  });

  it('mounts the GitHub workspace directly when a token exists, with no gate', () => {
    expect(shouldRenderWorkspace('/app', 'github-token', false)).toBe(true);
    expect(shouldRenderEntryGate('/app', 'github-token', false)).toBe(false);
    expect(shouldRenderAuthenticatedWorkspace('/app', 'github-token')).toBe(true);
    expect(shouldRenderAuthenticatedWorkspace('/app/', 'github-token')).toBe(true);
  });

  it('does not mount the workspace or gate on public routes, even when a token exists', () => {
    expect(shouldRenderWorkspace('/', 'github-token', true)).toBe(false);
    expect(shouldRenderEntryGate('/', null, false)).toBe(false);
    expect(shouldRenderAuthenticatedWorkspace('/', 'github-token')).toBe(false);
    expect(shouldRenderAuthenticatedWorkspace('/auth/login', 'github-token')).toBe(false);
  });
});
