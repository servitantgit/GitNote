import { describe, expect, it } from 'vitest';
import {
  transitionDocumentStatus,
  transitionRepositoryStatus,
  type DocumentWorkflowStatus,
  type RepositoryWorkflowStatus,
} from './workflow-status';

describe('document workflow transitions', () => {
  it.each([
    ['clean', 'edit', 'dirty'],
    ['saved', 'edit', 'dirty'],
    ['dirty', 'save-start', 'saving'],
    ['saving', 'save-success', 'saved'],
    ['saving', 'save-failure', 'error'],
    ['dirty', 'discard', 'clean'],
    ['conflict', 'save-start', 'conflict'],
    ['conflict', 'save-success', 'conflict'],
    ['conflict', 'resolve-conflict', 'dirty'],
    ['error', 'edit', 'dirty'],
  ] as const satisfies readonly [DocumentWorkflowStatus, Parameters<typeof transitionDocumentStatus>[1]['type'], DocumentWorkflowStatus][])(
    '%s + %s -> %s',
    (current, type, expected) => {
      expect(transitionDocumentStatus(current, { type })).toBe(expected);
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
