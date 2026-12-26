import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryGate } from './EntryGate';

describe('EntryGate', () => {
  afterEach(() => cleanup());
  it('puts GitHub login before the explicit local option in DOM/keyboard order', () => {
    const onOpenLocal = vi.fn();
    render(<EntryGate sessionEnded={false} onOpenLocal={onOpenLocal} />);

    const github = screen.getByRole('link', { name: 'Увійти через GitHub' });
    const local = screen.getByRole('button', { name: 'Відкрити локальний простір' });
    expect(github.getAttribute('href')).toBe('/auth/login');
    expect(github.compareDocumentPosition(local) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/тільки в цьому браузері на цьому пристрої/)).toBeTruthy();

    fireEvent.click(local);
    expect(onOpenLocal).toHaveBeenCalledOnce();
  });

  it('explains a dead GitHub session without claiming local data was lost', () => {
    render(<EntryGate sessionEnded onOpenLocal={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toContain('Сесію GitHub завершено.');
    expect(screen.getByRole('alert').textContent).toContain('залишилися в цьому браузері');
    expect(screen.getByRole('link', { name: 'Увійти через GitHub' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Відкрити локальний простір' })).toBeTruthy();
  });
});
