import { describe, expect, it } from 'vitest';
import { shouldRenderAuthenticatedWorkspace } from './route-access';

describe('authenticated workspace route', () => {
  it('does not mount the workspace when /app has no token', () => {
    expect(shouldRenderAuthenticatedWorkspace('/app', null)).toBe(false);
  });

  it('mounts the workspace only when /app has a token', () => {
    expect(shouldRenderAuthenticatedWorkspace('/app', 'github-token')).toBe(true);
    expect(shouldRenderAuthenticatedWorkspace('/app/', 'github-token')).toBe(true);
  });

  it('does not mount the workspace on public routes, even when a token exists', () => {
    expect(shouldRenderAuthenticatedWorkspace('/', 'github-token')).toBe(false);
    expect(shouldRenderAuthenticatedWorkspace('/auth/login', 'github-token')).toBe(false);
  });
});
