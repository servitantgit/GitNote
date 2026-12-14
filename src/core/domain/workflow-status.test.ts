import { describe, expect, it } from 'vitest';
import {
  transitionDocumentStatus,
  transitionRepositoryStatus,
  type DocumentWorkflowEvent,
  type DocumentWorkflowStatus,
  type RepositoryWorkflowEvent,
  type RepositoryWorkflowStatus,
} from './workflow-status';

describe('document workflow transitions', () => {
  it.each([
    ['clean', { type: 'edit' }, 'dirty'],
    ['saved', { type: 'edit' }, 'dirty'],
    ['dirty', { type: 'save-start' }, 'saving'],
    ['saving', { type: 'save-success' }, 'saved'],
    ['saving', { type: 'save-failure' }, 'error'],
    ['dirty', { type: 'discard' }, 'clean'],
    ['conflict', { type: 'save-start' }, 'conflict'],
    ['conflict', { type: 'save-success' }, 'conflict'],
    ['conflict', { type: 'resolve-conflict' }, 'dirty'],
    ['error', { type: 'edit' }, 'dirty'],
  ] as const satisfies readonly [DocumentWorkflowStatus, DocumentWorkflowEvent, DocumentWorkflowStatus][]) (
    '%s + %j -> %s',
    (current, event, expected) => {
      expect(transitionDocumentStatus(current, event)).toBe(expected);
    },
  );

  it('does not silently clear a conflict after a save attempt', () => {
    expect(transitionDocumentStatus('conflict', { type: 'save-success' })).toBe('conflict');
  });
});

describe('repository commit transitions', () => {
  it.each([
    ['idle', 'commit-start', 'committing'],
    ['committing', 'commit-success', 'committed'],
    ['committing', 'commit-failure', 'error'],
    ['conflict', 'commit-start', 'conflict'],
    ['conflict', 'commit-success', 'conflict'],
    ['conflict', 'resolve-conflict', 'idle'],
  ] as const satisfies readonly [RepositoryWorkflowStatus, Parameters<typeof transitionRepositoryStatus>[1]['type'], RepositoryWorkflowStatus][])(
    '%s + %s -> %s',
    (current, type, expected) => {
      expect(transitionRepositoryStatus(current, { type })).toBe(expected);
    },
  );
});
