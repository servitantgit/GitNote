import type { ReactNode } from 'react';

type UiDensity = 'comfortable' | 'compact';

export interface AppShellRegions {
  header: ReactNode;
  notice: ReactNode;
  sidebar: ReactNode;
  workspace: ReactNode;
  overlays: ReactNode;
}

export interface AppShellProps {
  appearance: {
    density: UiDensity;
  };
  regions: AppShellRegions;
}

/** Presentation-only composition boundary for the application layout. */
export function AppShell({ appearance, regions }: AppShellProps) {
  return (
    <main className={"app-shell" + (appearance.density === 'compact' ? ' density-compact' : '')}>
      {regions.header}
      {regions.notice}
      <div className="workspace">
        {regions.sidebar}
        {regions.workspace}
      </div>
      {regions.overlays}
    </main>
  );
}
