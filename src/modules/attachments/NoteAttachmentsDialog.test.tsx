import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoteAttachmentsDialog } from './NoteAttachmentsDialog';

vi.mock('../../infrastructure/storage/local-note-attachment-store', () => ({
  noteAttachmentStore: {
    list: vi.fn().mockResolvedValue([]),
    add: vi.fn(),
    remove: vi.fn(),
  },
}));

describe('NoteAttachmentsDialog local-only warning', () => {
  afterEach(() => cleanup());

  it('warns in a GitHub workspace even with zero attachments', async () => {
    render(<NoteAttachmentsDialog noteId="n1" noteTitle="Нотатка" localOnlyWarning onClose={vi.fn()} />);
    expect(await screen.findByText(/не потрапляють на GitHub/)).toBeTruthy();
  });

  it('does not warn in the local workspace', async () => {
    render(<NoteAttachmentsDialog noteId="n1" noteTitle="Нотатка" onClose={vi.fn()} />);
    expect(await screen.findByText(/ще не додано файлів/)).toBeTruthy();
    expect(screen.queryByText(/не потрапляють на GitHub/)).toBeNull();
  });
});
