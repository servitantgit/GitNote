/** Return true only when the authenticated workspace route has a credential. */
export function shouldRenderAuthenticatedWorkspace(pathname: string, token: string | null): boolean {
  return (pathname === '/app' || pathname === '/app/') && Boolean(token);
}
