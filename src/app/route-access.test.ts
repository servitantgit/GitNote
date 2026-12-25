import { describe, expect, it } from 'vitest';
import { shouldRenderAuthenticatedWorkspace, shouldRenderWorkspace } from './route-access';

describe('workspace route', () => {
  it('mounts the real local workspace on /app without a token', () => {
    expect(shouldRenderWorkspace('/app')).toBe(true);
    expect(shouldRenderWorkspace('/app/')).toBe(true);
    expect(shouldRenderAuthenticatedWorkspace('/app', null)).toBe(false);
  });

  it('requires a token only for the authenticated GitHub workspace', () => {
    expect(shouldRenderAuthenticatedWorkspace('/app', 'github-token')).toBe(true);
    expect(shouldRenderAuthenticatedWorkspace('/app/', 'github-token')).toBe(true);
  });

  it('does not mount the workspace on public routes, even when a token exists', () => {
    expect(shouldRenderWorkspace('/')).toBe(false);
    expect(shouldRenderAuthenticatedWorkspace('/', 'github-token')).toBe(false);
    expect(shouldRenderAuthenticatedWorkspace('/auth/login', 'github-token')).toBe(false);
  });
});
