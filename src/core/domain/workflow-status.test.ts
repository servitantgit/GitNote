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
    ['idle', { type: 'commit-start' }, 'committing'],
    ['committing', { type: 'commit-success' }, 'committed'],
    ['committing', { type: 'commit-failure' }, 'error'],
    ['conflict', { type: 'commit-start' }, 'conflict'],
    ['conflict', { type: 'commit-success' }, 'conflict'],
    ['conflict', { type: 'resolve-conflict' }, 'idle'],
  ] as const satisfies readonly [RepositoryWorkflowStatus, RepositoryWorkflowEvent, RepositoryWorkflowStatus][])(
    '%s + %j -> %s',
    (current, event, expected) => {
      expect(transitionRepositoryStatus(current, event)).toBe(expected);
    },
  );
});
