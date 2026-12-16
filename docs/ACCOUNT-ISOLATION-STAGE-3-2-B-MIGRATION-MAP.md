# Stage 3.2.b — Single-active-account session lifecycle

**Status:** Stage 3.2.b complete. All acceptance criteria passed on implementation commit `23ee62daec9cf2942df3ee7e2b7d34197aa08434`, CI run #977 (`49688944112`); the final E2E sequence correction is verified on `1e78dbedc2c9b624bd27b4c8b7bc9c260089ac3c`, CI #981 (`49691861209`), all five jobs successful.  
**Verified implementation commit:** `23ee62daec9cf2942df3ee7e2b7d34197aa08434` (CI #977, all five jobs successful).  
**Product decision:** GitNotes supports one active GitHub account per browser session. To use another account, the user logs out, the current session is safely closed and its account workspace cache is cleared, then the user logs in again. There is no account switcher, account registry, or simultaneous account workspace.

> This document supersedes the earlier multi-account isolation target and migration sequence. Do not continue implementing per-account database partitioning merely to complete the previous plan.

## 1. Required behavior

1. A verified GitHub login opens the single active GitNotes workspace.
2. Missing or invalid credentials must not mount the authenticated workspace.
3. Logout first checks unsaved documents, binary edits, attachments and in-progress operations. The user must explicitly confirm destructive cache cleanup when local-only work exists.
4. After confirmation, stop/invalidate work started by the old session, clear the app-owned workspace cache and credentials, close the database, and return to login.
5. A subsequent login, even with a different GitHub account, starts with no records from the previous account.
6. App/device preferences may persist only when explicitly classified as device-level. Workspace state, repository registrations, documents, attachments, search index, manifests and Git baselines are cleared.
7. A late async operation from the old session must not recreate or overwrite data after logout or write into the next session.

## 2. Deliberately out of scope

- Multiple account database namespaces such as `gitnote-account-<id>`.
- Simultaneous account sessions, account switching UI, account registry or per-account tabs.
- Per-account database factories/composition bundles solely to support multiple accounts.
- Two-account parallel database tests as a completion requirement.
- Legacy workspace import/export unless separately requested.

The current single shared app database is sufficient for the product requirement, provided logout cleanup and session invalidation are correct. Do not introduce a mutable global account selector.

## 3. Current implementation audit

Confirmed on reviewed `main`:

- `src/main.tsx` verifies GitHub identity before rendering the authenticated workspace when a token is present.
- The identity gate stores the verified numeric ID, but `<App />` currently receives no identity/session object.
- The app and storage services still use the shared `gitnote-local` Dexie singleton. That is acceptable for the revised single-active-account model; it is not acceptable to describe the old per-account isolation target as implemented.
- `application-logout-controller.ts` checks unsaved state, blocks certain active operations, invalidates pending saves and remote opens, broadcasts logout, clears browser data, clears credentials, closes the database and redirects.
- `logout-cleanup.ts` clears all database tables except `settings`, and app-owned Cache Storage entries.
- `github-session.ts` broadcasts a global logout to other tabs and provides a storage-event fallback.
- `src/main.tsx` uses `shouldRenderAuthenticatedWorkspace()` to keep `<App />` unmounted on `/app` without a token, then verifies the numeric GitHub identity before mounting. The route boundary is implemented and covered by `src/app/route-access.test.ts`.
- The database factory/session API and explicit adapter factories added during the superseded plan are not wired into the authenticated runtime. They currently add unused complexity and must be assessed for removal after reference/test inspection.

## 4. Minimal implementation sequence

### 3.2.b.1 — Enforce the authenticated route boundary
- [x] On `/app` with no token, render the sign-in/landing surface; never mount `App`.
- [x] Preserve the existing identity verification gate for tokens.
- [x] Add route-access and account-identity tests for no-token and verified-token behavior; invalid identity fails closed.
- [x] The App component is not mounted until identity verification succeeds, so its storage-dependent effects do not run before the gate.

### 3.2.b.2 — Make logout a hard session boundary
- [x] Completed the source-wide persistence audit: every Dexie table has creating/updating/deleting session-generation hooks; GitHub requests check the current session before network operations; no production Cache Storage writes exist outside logout cleanup; remaining localStorage writes are limited to sidebar width, session generation/owner, logout notification, and GitHub rate-limit pacing.
- [x] Dexie instances capture an origin-wide session generation. Logout advances it synchronously; every Dexie write hook and every GitHub API request rejects work from an older generation.
- [x] Session-generation validation now covers all Dexie write paths and GitHub requests, in addition to the existing autosave and remote-open invalidation.
- [x] The shared generation is stored in origin-scoped localStorage, so another tab's stale database handle is fenced even before its BroadcastChannel/storage logout notification is processed.
- [x] Verified GitHub account IDs are claimed under the cross-tab mutation lock; a second tab authenticated as a different account is blocked before `<App />` mounts. Logout releases the active-account claim only after browser-data cleanup succeeds.
- [x] Added a Chromium E2E scenario for account A active → account B blocked in another tab → logout A → fresh login B.
- [x] Preserved the existing unsaved-work confirmation, cancel path, and cleanup-failure handling. Unit tests verify that cleanup failure does not clear credentials, close the database, or redirect.
- [x] Added unit and Chromium E2E regression tests for stale database handles and a deferred write from another tab with logout notifications deliberately suppressed.

### 3.2.b.3 — Verify cleanup and preference boundaries
- [x] Enumerated all current Dexie tables (`drafts`, `notes`, `workspaces`, `fileNodes`, `binaryDocuments`, `searchDocuments`, `settings`, `noteAttachments`, `remoteFiles`, `remoteManifests`, `mutationLocks`) and verified the cleanup iterates every table except the deliberately filtered `settings` table. E2E seeds every registered table and asserts only the preserved default settings row remains.
- [x] Audited production Cache Storage usage: no application cache writes are present; logout removes every `gitnotes-` cache namespace and the E2E test verifies deletion.
- [x] Classified settings: device-level preferences retained are `theme`, `density`, `defaultMode`, `editorFontSize`, `lineWrapping`, `lineNumbers`, `outlineOpenByDefault`, `minimapOpenByDefault`, `rememberSidebarState`, and `sidebarOpen`; workspace-scoped `restoreTabs` is reset to `false`.
- [x] Verified logout does not modify GitHub repositories or remote content; the E2E test records GitHub requests and asserts there are no non-GET mutations.
- [x] E2E cleanup coverage seeds every registered Dexie table, including documents, binary records, attachments, search, VFS, manifests, baselines, workspace snapshot and mutation locks, then verifies all workspace tables are empty and only the default preferences row remains.

### 3.2.b.4 — Remove superseded multi-account scaffolding
- [x] Searched runtime and test references to `createAccountDatabase`, `createAccountDatabaseSession`, `createLocalDocumentSources` and `createLocalWorkspaceImageResolver`.
- [x] Confirmed these factories are absent from current source; `account-database-session.ts` is absent, and the remaining references are stale checklist text only. No deletion commit is needed.
- [x] Kept the shared `gitnote-local` singleton and existing storage adapters; no adapter rewrite was introduced for the superseded multi-account design.
- [x] No active tests remain whose purpose is parallel per-account database isolation; the tests now cover the single-active-account lifecycle.
- [x] Updated the active plan, migration map, project reference and historical Stage 3 documents to state the single-active-account decision; the original simultaneous multi-account proposal is explicitly marked superseded.

### 3.2.b.5 — Completion gate
- [x] E2E covers account A workspace → logout/clear → same-account re-login and refresh → different-account login with no A records visible; a different account in a concurrent tab is blocked until logout.
- [x] Added same-tab and cross-tab deferred old-session write regression tests; the cross-tab test suppresses logout notifications to prove the generation fence itself rejects the write.
- [x] Verified same-account re-login, same-account refresh, retained device preferences and `restoreTabs: false` after logout.
- [x] All five CI jobs passed on exact implementation-validation commit `23ee62daec9cf2942df3ee7e2b7d34197aa08434`: Unit tests, Production build, Chromium E2E, Firefox smoke and WebKit smoke.
- [x] Stage 3.2.b marked complete only after the exact-commit CI run was successful.

## 5. Guardrails

- Do not alter the editor, remote-first loading, GitHub repository behavior or document formats as part of this stage.
- Do not turn this into a general dependency-injection or Zustand refactor.
- Do not delete the legacy database or user data without an explicit migration decision.
- The active-account owner marker is origin-scoped and survives page refresh; it is released only after successful logout cleanup. Closing a tab without logging out does not authorize switching to a different account.
- Do not claim that logout/login isolation is complete until the route boundary, cleanup and late-operation tests pass.
- If an existing behavior already satisfies a requirement, preserve it and add/retain a test instead of rewriting it.

## 6. Current verified evidence

- Implementation and E2E validation commit: `23ee62daec9cf2942df3ee7e2b7d34197aa08434`, CI #977 (`49688944112`), all five jobs successful.
- Documentation follow-up commit: `430313ec0ded1e9e5d11b53cc313264e1cf0aaeb`, CI #978 (`49689732709`), all five jobs successful.
- Final test commit `1e78dbedc2c9b624bd27b4c8b7bc9c260089ac3c`, CI #981 (`49691861209`): all five jobs successful. It closes the automatic GitHub repository picker before the E2E test opens the account menu after OAuth.

### Final CI validation history

- CI #975 (`49687127271`) on `83822b03` passed all five jobs, including the new cross-tab account-owner gate.
- CI #976 (`49688115334`) exposed an incorrect E2E assertion: after logout, restoreTabs=false correctly leaves no document open after refresh. The screenshot showed the authenticated workspace shell and the expected “Немає відкритого документа” state; no application defect was found.
- The test now asserts the empty-document state after same-account refresh. CI #977 (`49688944112`) on `23ee62d` passed all five jobs.
- CI #980 (`49690926453`) exposed another E2E sequence issue: the different-account OAuth flow correctly opened the repository picker, whose backdrop intercepted the account-menu click. The trace and screenshot confirmed the picker was open; application behavior was unchanged.
- The test now explicitly closes that picker before opening the account menu. CI #981 (`49691861209`) on `1e78dbe` passed all five jobs.


## 7. Supplemental UI-level account-isolation regression

A further Chromium E2E scenario exercises the real workspace UI rather than seeding a synthetic note record:

- Authenticate as account A and connect its GitHub repository.
- Open a remote note and edit it through the workspace UI; verify its VFS entry is visible in the file tree and its content is persisted in the working cache.
- Confirm logout warns about the unsaved GitHub work, then explicitly clear the session.
- Authenticate as account B, connect B's repository, and verify A's note is absent from both the visible tree and the notes/fileNodes stores.
- Reload B's workspace and repeat the visibility assertion.

This supplements the existing table-by-table cleanup and deferred cross-tab write tests.

Validation: CI #1026 (`49756050509`) on code commit `2f3ac20eaa5eb83d2d5b70a6a6de66bb43feb4ee` passed all five jobs: 433 unit tests, 109 Chromium E2E tests, Firefox smoke, WebKit smoke and production build.
