# GitNotes — consolidated implementation plan (2026-12-16)

**Status:** Active execution plan. This document replaces earlier competing execution/refactor plans for the current work sequence.
**Repository:** `servitantgit/GitNote`, target branch `main`
**Product boundary (priority corrected 2026-12-26):** GitHub-backed workspaces are primary; local workspace is secondary/explicit while signed in, independent and preserved. Browser storage for a GitHub workspace is its local cache/working area; the local workspace is a separate persistent workspace.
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

**Status: Complete.** Stage 4 exit gate passed on main SHA `c9ffc7093f568541e9b5e4e3e8553e11dbfd84b4` after all five required CI jobs succeeded.

### Contract

- A remote manifest entry is a first-class Working Tree item, independent of a locally materialized document.
- Rename/move is represented by branch-scoped path operations; delete is represented by a tombstone.
- Commit uses the original blob SHA for a path reuse/move and a delete operation for the old path or tombstone. Unchanged blob bodies are not downloaded.
- UI path actions for remote-only entries are enabled only after domain and commit-plan behavior are complete.
- Explicit Markdown rename/move follows the approved Option A policy: scan repository Markdown for inbound links, rewrite only changed content, show count/progress/failure, and commit path plus content changes atomically. Repository open/refresh and ordinary remote-only operations remain metadata-only.
- No partial sequence of per-file GitHub commits; a failed scan aborts before relocation and pending local work remains recoverable.

### Verified implementation and completion evidence

The implementation and verification details are retained in [REMOTE-ONLY-WORKING-TREE-STAGE-7.md](./REMOTE-ONLY-WORKING-TREE-STAGE-7.md). The five Stage 4 workstreams are complete:

- [x] **Domain:** branch-scoped `remotePathOperations`, immutable source metadata, composed folder/file moves, move-back cancellation, tombstones, collision rejection, materialization and branch isolation. Regression tests cover repeated folder moves, deleting moved folders with remote descendants, and stale source SHA.
- [x] **Working Tree/commit plan:** remote-only rename/move uses original blob SHA reuse plus source delete; tombstones emit delete only. Confirmed commits reconcile manifest head/files and clear only committed overlays. Single-document Save after materialization also reconciles the branch manifest. Stale manifest/source checks prevent unverified writes.
- [x] **Unit/integration tests:** cover path operation composition, folder descendants, branch isolation, collisions, stale manifest/source SHA, manifest projection, materialization, post-commit reconciliation and Save. The 10,000-entry projection test verifies metadata-only behavior.
- [x] **UI:** remote-only file/folder context actions and drag-and-drop are enabled through `WorkspaceFileTree`.
- [x] **E2E:** UI tests cover remote-only rename/move/delete, explicit link-rewrite confirmation/progress/failure, atomic commit, refresh persistence, unchanged blob bodies not fetched, and a 10,000-descendant folder move via drag-and-drop.

**Final merge and CI evidence (all five required jobs passed on each listed SHA):**

| PR | Purpose | Merge SHA | PR validation | Main push CI |
|---|---|---|---|---|
| #20 | Remote-only Working Tree UI/E2E coverage | `2df10753b327ab224cdbd36df21d2add341d2e5a` | PR checks passed | #1077, `50103643461`, success |
| #21 | Remote-open edit race regression | `1a1af7a4fb1d3d4ff3a0ca21f462a894130f9d66` | #1081, `50104685222`, success | #1082, `50110106004`, success |
| #22 | 10,000-descendant remote-only drag-and-drop E2E | `c9ffc7093f568541e9b5e4e3e8553e11dbfd84b4` | #1083, `50110386341`, success | #1084, `50112164610`, success |

The final main push CI #1084 passed Unit tests, Production build, Browser tests (Chromium), Browser smoke (Firefox) and Browser smoke (WebKit) on exact final main SHA `c9ffc7093f568541e9b5e4e3e8553e11dbfd84b4`.

**Stop line:** do not mix this stage with account isolation, office-engine work, broad UI redesign, schema changes unrelated to the approved additive path-operation table, or local-workspace product decisions.

**Stage 4 exit gate: PASSED.** All five steps are complete; required CI jobs are green on exact final main SHA `c9ffc7093f568541e9b5e4e3e8553e11dbfd84b4`; remote-only path operations survive commit and refresh without fetching unchanged file bodies.

## Stage 5 — Local workspace and GitHub workspace parity (P2, separate track)

**Product decision: retain both workspace types as equally first-class, independent workspaces.** The decision is recorded in [PRODUCT-DECISION-FIRST-CLASS-LOCAL-WORKSPACE.md](./PRODUCT-DECISION-FIRST-CLASS-LOCAL-WORKSPACE.md). It supersedes the unresolved removal/temporary-mode proposal previously listed as R-03 in `ROADMAP.md`.

This stage is not a migration away from local-only mode. No local-workspace entry point, persistent local data model, or local-only workflow may be removed or downgraded as part of this stage.

1. [x] Audit local-workspace behavior against the same core usability expectations as GitHub workspaces: create/open/edit/save, files and folders, attachments, search, tabs, refresh/restart persistence, and clear workspace identity.
2. [x] Verify isolation between local workspace data and every GitHub repository/branch workspace, including tabs, caches, file trees, attachments, search indexes and Working Tree state. File trees, documents, attachments and Working Tree are repository-scoped; tabs intentionally remain global with repository/branch identity and inactive-tab protections. Search isolation was fixed and regression-tested in this stage.
3. [x] Verify logout behavior preserves the explicit user warning/confirmation contract and does not change remote GitHub content. Existing controller and browser tests confirm explicit confirmation, local cleanup and no GitHub remote writes. Treat local workspace data according to the existing approved logout cleanup behavior; do not silently change its lifecycle.
4. [x] Identify concrete parity gaps or defects from code/tests. The confirmed defect was global search indexing/querying across all workspaces despite the UI describing a workspace search.
5. [x] Complete the evidence-backed search isolation fix with a migration and regression tests. Any change to persistence, import/export, logout retention, or workspace switching requires explicit approval if it changes the user-visible contract.

### Stage 5 audit findings

Audited initially on main SHA `5835dd1a9534a72c63b5b5b8eaeae1d66d489b10`:

- The local workspace is registered at startup under `local-workspace`, stores documents and folders persistently in IndexedDB, and supports create/open/edit/save, file-tree operations, note-owned attachments and reload restoration.
- GitHub repository/branch workspaces use stable branch-scoped IDs. Their file nodes, notes, binary documents, remote baselines, manifests, path operations and Working Tree reads are scoped by repository ID. Note attachments are scoped by globally unique note ID.
- Tabs intentionally remain in the global tab strip under the existing approved UX. Every tab retains repository/branch identity; selecting an inactive tab does not silently activate remote operations. This is preserved, not treated as a defect.
- Logout is explicit and destructive only after confirmation. It clears GitNotes-controlled workspace tables, including the persistent local workspace, but does not issue GitHub writes. This existing lifecycle is unchanged by the first-class local-workspace decision.
- Search was not isolated: `LocalSearchDocument` had no repository identity, index synchronization included all notes and binary documents, and exact/fuzzy queries searched the shared index. This stage added repository identity, workspace-specific gram keys, an additive IndexedDB v15 migration and tests for cross-workspace search isolation.

### Stage 5 completion evidence

- PR #25: [workspace-scoped search](https://github.com/servitantgit/GitNote/pull/25), merged by squash.
- Merge/main SHA: `e42abaa3a2d49fbe5cc796a14c83a0b96482fc51`.
- Main CI run #1097, run ID `50156287562`: all five jobs succeeded on that exact SHA: Unit tests, Production build, Browser tests (Chromium), Browser smoke (Firefox), Browser smoke (WebKit).
- Cloudflare Pages check completed successfully: deployment of `e42abaa` reported **Deployed successfully**.
- Search isolation implementation: `LocalSearchDocument.repositoryId`, workspace-specific `workspaceGrams`, IndexedDB schema v15 migration, repository-scoped index synchronization and exact/fuzzy queries.
- Regression evidence: unit tests for workspace-key and service isolation, migration planner tests, browser migration test v14→v15, and E2E search isolation for local and GitHub workspaces, including one-character fallback.

**Stage 5 exit gate: PASSED.** Both workspace types remain first-class and independently usable; workspace-owned data and search are isolated; global tabs preserve their explicitly approved cross-workspace UX with repository/branch identity and inactive-tab protections; logout retains its existing confirmation and cleanup contract. The migration and regression tests passed on the exact deployed main SHA.

## Explicit non-goals

- Simultaneous multi-account databases/workspaces.
- Realtime collaboration or CRDT.
- Cross-format conversion.
- Full offline service-worker mode.
- Office-engine rewrite.
- Removing or downgrading the persistent local workspace.
- General Zustand/AppShell or App.tsx refactoring.
- New UI redesign outside the specific remote-only file actions.

## Execution rules

- Read `docs/AGENT.md`, `docs/PROJECT_DOCS.md`, and the relevant domain/research documents before implementation.
- Compare behavior with the working MD-Editor implementation where relevant; do not modify MD-Editor.
- Work in small, reviewable changes. Every behavior change needs focused tests and relevant E2E coverage.
- When tests fail, identify the root cause from logs and code before changing implementation; do not stack speculative fixes.
- Record exact commit SHA and CI run ID. A CI result only verifies the SHA on which it ran.
- Do not mark a stage complete until its exit gate is satisfied.
