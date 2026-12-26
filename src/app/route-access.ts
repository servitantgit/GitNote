export function isWorkspaceRoute(pathname: string): boolean {
  return pathname === '/app' || pathname === '/app/';
}

/**
 * /app mounts the workspace for a verified-token session, or for a signed-out
 * session only after the user explicitly chose the local workspace. A cold
 * signed-out launch renders the GitHub-first entry gate instead of silently
 * opening local.
 */
export function shouldRenderWorkspace(
  pathname: string,
  token: string | null = null,
  localWorkspaceChosen = false,
): boolean {
  return isWorkspaceRoute(pathname) && (Boolean(token) || localWorkspaceChosen);
}

export function shouldRenderEntryGate(
  pathname: string,
  token: string | null,
  localWorkspaceChosen: boolean,
): boolean {
  return isWorkspaceRoute(pathname) && !token && !localWorkspaceChosen;
}

export function shouldRenderAuthenticatedWorkspace(pathname: string, token: string | null): boolean {
  return isWorkspaceRoute(pathname) && Boolean(token);
}
