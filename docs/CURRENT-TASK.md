# Current task — GitNotes

Last checked: 2026-12-20 CET
Repository: servitantgit/GitNote
Branch: main
Verified code HEAD: d1ea011ff6ccf2f17ac2e61c8cd335488cb4566f

## Completed

The approved transfer from `refactor/finish-app-workflow-extraction` is implemented on `main`.

- Extracted document opening into `src/app/controllers/document-open-workflow-controller.ts`.
- Extracted note deletion lifecycle into `src/app/controllers/note-document-operations-controller.ts`.
- Added focused unit tests for both controllers, covering local/remote opening, internal links, missing files, exit guards, deletion and storage errors.
- Kept React state and UI composition in `App.tsx`; wired the workflows through `useApplicationController`.
- Follow-up cleanup removed unused declarations reported by TypeScript.

## Verification

Code SHA `d1ea011ff6ccf2f17ac2e61c8cd335488cb4566f` passed all five CI jobs in run `50669833316`: Unit tests, Production build, Chromium E2E, Firefox smoke and WebKit smoke.

## Remaining closure

Update and verify the architecture documentation, then run CI on the documentation commit. Do not delete `refactor/finish-app-workflow-extraction` until that final CI is green and the selected implementation is confirmed on `main`. No next implementation task is approved here.
