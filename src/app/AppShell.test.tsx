import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppShell } from './AppShell';

describe('AppShell', () => {
  it('composes the supplied layout regions in their established order', () => {
    const { container } = render(
      <AppShell
        appearance={{ density: 'comfortable' }}
        regions={{
          header: <header>Header slot</header>,
          notice: <div role="alert">Notice slot</div>,
          sidebar: <aside>Sidebar slot</aside>,
          workspace: <section>Workspace slot</section>,
          overlays: <div role="dialog">Overlay slot</div>,
        }}
      />,
    );

    const shell = container.querySelector('main.app-shell');
    expect(shell).not.toBeNull();
    expect(shell?.classList.contains('density-compact')).toBe(false);
    expect(screen.getByText('Header slot').textContent).toBe('Header slot');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Notice slot');
    expect(screen.getByText('Sidebar slot').parentElement?.classList.contains('workspace')).toBe(true);
    expect(screen.getByText('Workspace slot').parentElement?.classList.contains('workspace')).toBe(true);
    expect(container.querySelector('[role="dialog"]')?.textContent).toBe('Overlay slot');
    expect(Array.from(shell!.children).map(element => element.tagName)).toEqual([
      'HEADER', 'DIV', 'DIV', 'DIV',
    ]);
  });

  it('applies compact density without owning or changing region content', () => {
    render(
      <AppShell
        appearance={{ density: 'compact' }}
        regions={{
          header: <header>Header</header>,
          notice: null,
          sidebar: <aside>Sidebar</aside>,
          workspace: <section>Content</section>,
          overlays: null,
        }}
      />,
    );

    expect(screen.getByText('Header').closest('main')?.classList.contains('density-compact')).toBe(true);
    expect(screen.getByText('Sidebar').textContent).toBe('Sidebar');
    expect(screen.getByText('Content').textContent).toBe('Content');
  });
});
