# Stage 5 — Per-document viewer failure isolation

**Status:** Planned / baseline inspected (2026-12-16).  
**Repository:** `servitantgit/GitNote`, `main`  
**Audit item:** A-04 (P1).

## Baseline inspected

Existing implementation is partially complete:

- `src/app/DocumentViewerBoundary.tsx` provides `RetryableDocumentViewer`, a per-viewer React Error Boundary, Suspense fallback, Retry and Close actions.
- `src/app/AppWorkspace.tsx` wraps lazy Office, HTML, PDF and image viewers independently. A render exception or rejected lazy import therefore has a document-local fallback.
- `src/app/DocumentViewerBoundary.test.tsx` covers rejected lazy import + retry and render exception + close, but its shell assertion uses a sibling placeholder rather than two real document panels.
- Office/HTML/PDF/image viewers expose asynchronous errors through callbacks or iframe/image events. `App.tsx` currently maps `onBinaryError` to the global `setStorageError`; these failures do not transition the affected document panel into the same local error/retry state.
- PDF iframe load failure handling and worker/iframe lifecycle handling need verification. React Error Boundaries do not catch event-handler, promise, iframe, worker or network errors.

## Scope and design

Do not replace or duplicate the existing boundary. Extend the current per-document boundary so both React render/lazy-import failures and reported asynchronous viewer failures produce the same document-local fallback.

Requirements:

1. Each binary document panel owns its own failure state. A failed hidden/inactive viewer must not unmount or obscure another panel or the application shell.
2. Viewer `onError` callbacks must be routed into that panel's boundary. Avoid showing a duplicate global storage error for the same viewer failure.
3. Retry must clear the panel failure and create a fresh lazy component instance; for asynchronous viewer failures it must also remount/reinitialize the viewer lifecycle where required.
4. Close must close only the failing tab.
5. The fallback must identify the document and expose accessible Retry/Close controls.
6. Do not claim that every iframe/worker failure is observable. Add explicit handlers only where the browser/API provides a reliable signal; document unavoidable limitations.
7. Keep document save/dirty state and other open panels intact when a viewer fails or retries.

## Implementation sequence

1. [x] Inventory current boundary, lazy viewer wiring, and async error routes.
2. [ ] Route Office/HTML/PDF/image asynchronous errors to the owning document boundary.
3. [ ] Make Retry reinitialize the affected viewer lifecycle without resetting neighboring tabs or dirty state.
4. [ ] Add component tests proving one failing viewer does not remove a sibling panel; cover async error, Retry and Close.
5. [ ] Add browser-level regression coverage for at least one real document panel failure and verify shell + neighboring panel remain usable.
6. [ ] Verify iframe/image/worker error reporting paths; handle reliable events and document browser limitations.
7. [ ] Run all five CI jobs and record the exact green commit/run.

## Acceptance criteria

- Rejected lazy import and render exception remain isolated to the corresponding document panel.
- Async errors reported by Office/HTML/PDF/image viewers transition only that panel to the error fallback.
- Retry actually remounts/reinitializes the failed viewer and does not reuse a rejected lazy import.
- Close removes only the failing tab.
- Another open document and workspace shell remain interactive throughout.
- Existing dirty/save state is not silently discarded.
- All five CI jobs pass on the final implementation commit.

## Guardrails

- No app-wide Error Boundary as a substitute for per-document isolation.
- Do not swallow errors or merely log them while leaving a broken/blank viewer.
- Do not weaken existing assertions or turn genuine errors into success states.
- Do not reset the entire workspace to retry one viewer.
- Keep the scope to viewer failure isolation; do not refactor unrelated App orchestration.
