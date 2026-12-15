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
    expect(shell).not.toHaveClass('density-compact');
    expect(screen.getByText('Header slot')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Notice slot');
    expect(screen.getByText('Sidebar slot').parentElement).toHaveClass('workspace');
    expect(screen.getByText('Workspace slot').parentElement).toHaveClass('workspace');
    expect(screen.getByRole('dialog')).toHaveTextContent('Overlay slot');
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

    expect(screen.getByText('Header').closest('main')).toHaveClass('density-compact');
    expect(screen.getByText('Sidebar')).toBeInTheDocument();
    expect(screen.getByText('Content')).toBeInTheDocument();
  });
});
