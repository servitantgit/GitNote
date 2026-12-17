# GitNotes — consolidated implementation plan (2026-12-16)

**Status:** Active execution plan. This document replaces earlier competing execution/refactor plans for the current work sequence.
**Repository:** `servitantgit/GitNote`, target branch `main`
**Product boundary:** remote-first GitHub workspace; browser storage is a temporary cache.
**Scope rule:** complete stages in order. Do not start unrelated refactors or expand scope without explicit approval.

## Stage 3 — Close open stage documents (P1)

### 3.1 HTML Preview security — A-03

- [x] Safe-mode iframe sandbox omits `allow-forms`; active-content mode grants it only after explicit user opt-in.
- [x] Regression coverage includes fetch, XHR, external images, redirects, form submission, opaque-origin isolation and print bridge.
- [x] Full CI passed on commit `74e205dae091bddbe0931a0f8cf282940f0e46a6`: GitHub Actions run #985, run ID `49704087134`; Production build, Unit tests, Chromium E2E, Firefox smoke and WebKit smoke all succeeded.
- [x] Verification and evidence are recorded in [HTML-PREVIEW-SECURITY-STAGE-4.md](./HTML-PREVIEW-SECURITY-STAGE-4.md).

### 3.2 Audit A-01 — autosave dirty-generation race

- [x] Fixed with per-document `dirtyGenerations` in `src/app/hooks/useDocumentSave.ts`: an older in-flight flush cannot clear a newer body/title edit.
- [x] Deterministic deferred-promise regression tests in [useDocumentSave.test.ts](../src/app/hooks/useDocumentSave.test.ts): `does not clear a newer edit when an older flush finishes`, `does not clear a newer title edit when an older flush finishes`, and the follow-up autosave/error-path tests.
- [x] Audit finding updated to fixed with implementation and test references.

### 3.3 Documentation hygiene

- [x] Keep this document as the single active execution plan for stages 3–5.
- [x] Remove the obsolete Zustand/Application Shell implementation plan and remove active navigation to it.
- [x] Retain historical verification records, architecture contracts, product decisions and completed-stage evidence; do not delete technical history.
- [x] Mark superseded multi-account proposals as historical only; the approved model remains one active GitHub account per origin with explicit logout before switching.

**Stage 3 exit gate:** all verification evidence is linked, obsolete active-plan pointers are removed, and documentation contains no instruction to resume superseded work.

## Stage 4 — Remote-only Working Tree (Stage 7, P1)

**Goal:** allow rename, move and delete of remote-only files without materializing their blob bodies, while preserving MD-Editor-compatible link behavior for explicit rename/move.

### Contract

- A remote manifest entry is a first-class Working Tree item, independent of a locally materialized document.
- Rename/move is represented by branch-scoped path operations; delete is represented by a tombstone.
- Commit uses the original blob SHA for a path reuse/move and a delete operation for the old path or tombstone. Unchanged blob bodies are not downloaded.
- UI path actions for remote-only entries are enabled only after domain and commit-plan behavior is complete.
- Explicit Markdown rename/move follows the approved Option A policy: scan repository Markdown for inbound links, rewrite only changed content, show count/progress/failure, and commit path plus content changes atomically. Repository open/refresh and ordinary remote-only operations remain metadata-only.
- No partial sequence of per-file GitHub commits; a failed scan aborts before relocation and pending local work remains recoverable.

### Existing verified implementation

The following work is already recorded in [REMOTE-ONLY-WORKING-TREE-STAGE-7.md](./REMOTE-ONLY-WORKING-TREE-STAGE-7.md):
- [x] Branch-scoped `remotePathOperations` persistence and additive Dexie v14 migration.
- [x] Remote-only VFS move/delete overlay, tombstones and manifest projection.
- [x] Sparse Working Tree representation and commit planning that reuses original blob SHA or emits delete without downloading unchanged bodies.
- [x] Materialization of a moved remote-only file from its immutable source path/SHA.
- [x] Bounded-concurrency Markdown link scan, atomic materialization of changed notes, explicit confirmation/progress/result handling.
- [x] Unit/integration coverage and recorded green CI through CI #1013 (all five jobs).
- [x] Added E2E proof for a remote-only binary move with inbound Markdown-link rewrite in one atomic GitHub commit, reuse of the original binary blob SHA, no binary-body download, and path preservation after refresh. PR #14 merged as `777e38230fa649c864b3e6547ea7932e4ce9b45d`; full push CI run #1050 (`50063375102`) passed on that exact SHA: Unit tests, Production build, Chromium, Firefox and WebKit. PR validation run #1049 also passed.
- [x] Added domain regression tests for repeated folder moves, deleting a moved folder with remote descendants, and repository/branch isolation. PR #16 merged as `8557814eb444a9b30f1155e3f2cd4034ebe88cd1`; PR CI run #1052 (`50091111613`) passed all five jobs. Full push CI run #1053 (`50093579591`) is still running on the merge SHA; this does not yet close the domain-completion or Stage 4 gates.

### Remaining implementation order

1. [ ] **Domain completion:** finish and verify tombstone/relocate semantics for files and folders, including repeated operations and branch isolation. Reconcile any remaining edge cases against the existing overlay contract; do not duplicate already completed work.
2. [ ] **Working Tree/commit plan:** verify `buildWorkingTree` and `buildWorkingTreeCommitPlan` handle remote-only rename, move and delete without requiring a local document. Include post-commit manifest reconciliation and single-document Save after materialization.
3. [ ] **Unit tests:** cover rename-only, move-only and delete-only remote files, stale source SHA/manifest, folder descendants, branch isolation, conflicts and the guarantee that unchanged blobs are not fetched.
4. [ ] **UI:** enable context actions and drag/drop in `WorkspaceFileTree` for remote-only files and folders containing remote-only descendants. Do not enable them before the domain and commit-plan gates pass.
5. [ ] **E2E:** remote-only rename/move/delete through the UI, explicit link-rewrite confirmation/progress/failure, one atomic commit, refresh preserving the final path, and assertions that unchanged remote-only blobs are not fetched. Include a large manifest fixture (at least 10,000 entries).

**Stop line:** do not mix this stage with account isolation, office-engine work, broad UI redesign, schema changes unrelated to the approved additive path-operation table, or local-workspace product decisions.

**Stage 4 exit gate:** all five steps above complete, all required CI jobs green on the exact final commit, and remote-only path operations survive commit and refresh without fetching unchanged file bodies.

## Stage 5 — Legacy local workspace (P2, separate track)

This stage does not block stages 3–4.

1. [ ] Inventory every remaining `LOCAL_REPOSITORY_ID` first-class UX path and its runtime/storage dependencies.
2. [ ] Make an explicit product decision: retain local-only access as a temporary guest/import surface or remove the entry point.
3. [ ] Define a safe migration for existing local notes, including an optional “publish to new repository” flow. Never silently delete or overwrite local data.
4. [ ] Record the decision and migration epic in [ROADMAP.md](./ROADMAP.md), not as an unrelated bugfix.

## Explicit non-goals

- Simultaneous multi-account databases/workspaces.
- Realtime collaboration or CRDT.
- Cross-format conversion.
- Full offline service-worker mode.
- Office-engine rewrite.
- Expanding local-only into a second permanent product mode.
- General Zustand/AppShell or App.tsx refactoring.
- New UI redesign outside the specific remote-only file actions.

## Execution rules

- Read `docs/AGENT.md`, `docs/PROJECT_DOCS.md`, and the relevant domain/research documents before implementation.
- Compare behavior with the working MD-Editor implementation where relevant; do not modify MD-Editor.
- Work in small, reviewable changes. Every behavior change needs focused tests and relevant E2E coverage.
- When tests fail, identify the root cause from logs and code before changing implementation; do not stack speculative fixes.
- Record exact commit SHA and CI run ID. A CI result only verifies the SHA on which it ran.
- Do not mark a stage complete until its exit gate is satisfied.
