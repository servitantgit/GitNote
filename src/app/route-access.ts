export function isWorkspaceRoute(pathname: string): boolean {
  return pathname === '/app' || pathname === '/app/';
}

/** /app is the real local workspace without a token and the GitHub workspace with one. */
export function shouldRenderWorkspace(pathname: string): boolean {
  return isWorkspaceRoute(pathname);
}

export function shouldRenderAuthenticatedWorkspace(pathname: string, token: string | null): boolean {
  return isWorkspaceRoute(pathname) && Boolean(token);
}
