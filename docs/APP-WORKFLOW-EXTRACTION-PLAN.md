# App.tsx — targeted application workflow extraction

**Status:** completed and integrated into `main`.
**Repository:** `servitantgit/GitNote`
**Original working branch:** `refactor/finish-app-workflow-extraction`
**Current verified main:** `2bd8bf8839deaa6c730222eaf5a34d1da36a80a5`

## Purpose and scope

The approved task was to move three remaining use-case workflows out of `src/app/App.tsx` while preserving React/editor/runtime state and user-visible behavior. It was not a general rewrite of App, a new Zustand migration, or a mechanical line-count reduction.

## Approved work and result

1. **Open binary documents.** The orchestration is owned by `document-open-workflow-controller.ts`; the existing `binary-document-operations-controller.ts` continues to own binary create/import/save/delete operations. React viewer state remains in App.
2. **Open VFS file nodes and internal workspace links.** The workflow is owned by `document-open-workflow-controller.ts`. It preserves local/remote branching, source-tab repository/branch context, lazy GitHub blob loading, path/manifest/tree lookup, stale-open and session-exit guards, and structured diagnostics for internal-link failures.
3. **Delete the active Markdown note.** The lifecycle is owned by `note-document-operations-controller.ts`, preserving confirmation, note/attachment cleanup, unsaved-state reset, tab closure, replacement-note creation, workspace persistence and error handling.
4. **Tests, E2E compatibility and documentation.** Focused controller tests cover local/remote binary and file opens, internal links, missing files, session-exit guards, deletion confirmation/cancellation and storage failures. Existing browser contracts were retained. Architecture, project reference and decision records describe the boundaries.

## Architecture boundary after extraction

- `useApplicationController` composes startup, repository, logout, remote refresh/sync, tree, binary-document, GitHub commit, document-open and note-document controllers.
- `App.tsx` remains the React composition boundary for hooks, React/editor/runtime state, dependency wiring, dialog and presentation adapters, and callbacks passed to `AppShell`/feature components.
- `AppWorkspace`, `AppShell`, `AppHeader`, `AppSidebar` and `AppOverlays` remain presentation boundaries.
- Further extraction must be based on a cohesive use case and a clear dependency contract, not on a fixed number of lines. Preserve the approved local workspace, GitHub remote-first behavior, global tabs with repository/branch identity, explicit Save/Commit distinction and existing logout contract.

## Verification evidence

- Code extraction: `620a28dc8b9d8674374b8557226b5437e38d80b2`.
- TypeScript cleanup after `noUnusedLocals` CI failure: `d1ea011ff6ccf2f17ac2e61c8cd335488cb4566f`.
- Code CI run `50669833316`: all five jobs passed (Unit tests, Production build, Chromium E2E, Firefox smoke, WebKit smoke).
- Documentation reconciliation: `2bd8bf8839deaa6c730222eaf5a34d1da36a80a5`.
- Documentation commit CI run `50670468225` (#1150): all five jobs passed and Cloudflare Pages reported successful deployment.

## Explicit non-goals

- Rewriting all of `App.tsx` or targeting an arbitrary line count.
- Repeating the Zustand/WorkspaceManager or AppShell presentation migrations.
- Changing workspace product semantics, Save/Commit behavior, remote loading, tab identity or logout behavior.
- Refactoring editor, Office engine, GitHub transport or storage modules without a separate evidence-based scope.
