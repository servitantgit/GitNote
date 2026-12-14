export type DocumentWorkflowStatus = 'clean' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'error';
export type RepositoryWorkflowStatus = 'idle' | 'committing' | 'committed' | 'conflict' | 'error';

export type DocumentWorkflowEvent =
  | { type: 'edit' }
  | { type: 'save-start' }
  | { type: 'save-success' }
  | { type: 'save-failure' }
  | { type: 'conflict' }
  | { type: 'resolve-conflict' }
  | { type: 'discard' };

export type RepositoryWorkflowEvent =
  | { type: 'commit-start' }
  | { type: 'commit-success' }
  | { type: 'commit-failure' }
  | { type: 'conflict' }
  | { type: 'resolve-conflict' };

export function transitionDocumentStatus(
  current: DocumentWorkflowStatus,
  event: DocumentWorkflowEvent,
): DocumentWorkflowStatus {
  switch (event.type) {
    case 'edit':
      return 'dirty';
    case 'save-start':
      return current === 'conflict' ? current : 'saving';
    case 'save-success':
      return current === 'conflict' ? current : 'saved';
    case 'save-failure':
      return current === 'conflict' ? current : 'error';
    case 'conflict':
      return 'conflict';
    case 'resolve-conflict':
      return current === 'conflict' ? 'dirty' : current;
    case 'discard':
      return 'clean';
  }
}

export function transitionRepositoryStatus(
  current: RepositoryWorkflowStatus,
  event: RepositoryWorkflowEvent,
): RepositoryWorkflowStatus {
  switch (event.type) {
    case 'commit-start':
      return current === 'conflict' ? current : 'committing';
    case 'commit-success':
      return current === 'conflict' ? current : 'committed';
    case 'commit-failure':
      return current === 'conflict' ? current : 'error';
    case 'conflict':
      return 'conflict';
    case 'resolve-conflict':
      return current === 'conflict' ? 'idle' : current;
  }
}
