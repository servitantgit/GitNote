# Stage 3.2 — Single-active-account session lifecycle

**Status:** Stage 3.2 complete. Implementation and CI evidence are recorded in [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md).  
**Verified implementation commit:** `23ee62daec9cf2942df3ee7e2b7d34197aa08434`; CI #977 passed all five jobs. Documentation reconciliation `77ff868681c0db95884c109ef5e1ff9a0ecfc188` was followed by the E2E sequence correction `1e78dbedc2c9b624bd27b4c8b7bc9c260089ac3c`; CI #981 passed all five jobs.  
**Repository:** `servitantgit/GitNote`, `main`  
**Approved product decision:** one active GitHub account at a time. To use another account, log out, clear the active workspace cache, then authenticate again.

## 1. Product boundary

GitNotes does not need simultaneous multi-account support. There will be no account switcher, account registry, parallel workspaces or per-account database namespaces.

The browser may retain one shared app database/cache because only one authenticated account is active at a time. The security/correctness boundary is logout: unsaved work must be handled explicitly, old-session operations must be invalidated, workspace/account data must be cleared, credentials removed, and the database closed before another login can use the app.

Device-level preferences may survive logout only after field-by-field classification. Workspace state and all account-derived cache data must not survive.

## 2. Why the previous plan is superseded

The earlier proposal to create `gitnote-account-<numeric-id>` databases and inject immutable database sessions through every storage adapter was designed for independent, potentially simultaneous account workspaces. That is not the required product behavior.

The existing runtime already uses one shared `gitnote-local` database and has a guarded logout controller plus browser-data cleanup. Completing the previous adapter migration would add substantial complexity without delivering a needed user-facing capability.

The account database factory/session API and adapter factories added during that exploration are not used by the authenticated runtime. Their removal is planned after reference/test inspection, not by blindly deleting code.

## 3. Confirmed current implementation

- GitHub identity is verified through `/user` before the authenticated workspace mounts. Missing, invalid or unverifiable identity fails closed.
- The authenticated runtime uses one shared `gitnote-local` Dexie database and the existing module-level storage services. There are no per-account database namespaces or account-switching UI.
- A verified account ID claims the shared workspace through the cross-tab mutation lock. A second tab authenticated as a different account is blocked before `<App />` mounts.
- Logout checks unsaved documents, binary edits, attachments and active operations. After explicit confirmation it invalidates pending work, advances the shared session generation, broadcasts logout, clears workspace data and app-owned caches, removes credentials, releases the account claim, closes the database and redirects.
- Every Dexie table has session-generation write guards. GitHub API requests reject stale sessions. Tests cover a deferred write from another tab even when logout notifications are suppressed.
- Logout retains only classified device preferences: `theme`, `density`, `defaultMode`, `editorFontSize`, `lineWrapping`, `lineNumbers`, `outlineOpenByDefault`, `minimapOpenByDefault`, `rememberSidebarState`, and `sidebarOpen`. Workspace-scoped `restoreTabs` resets to `false`.
- E2E coverage verifies account A → logout/cleanup → same-account re-login and refresh → different-account login without A data; a different account in a concurrent tab is blocked until logout. An additional browser scenario edits an unsaved GitHub-backed note through the UI, verifies its tree entry, logs out, then verifies a different account cannot see the note in the tree or IndexedDB, including after reload.
- The complete execution record and CI evidence are in [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](./ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md).

## 4. Scope and implementation order

All five steps are complete:

1. [x] Enforce the authenticated route boundary.
2. [x] Make logout a hard session boundary and prevent late writes.
3. [x] Verify complete workspace/cache cleanup and classify preferences.
4. [x] Remove or confirm absence of unused multi-account database/session scaffolding.
5. [x] Add login A → logout → login B and deferred-operation regression tests; require green full CI.

No editor redesign, remote-first loading change, Git workflow rewrite, Zustand refactor or general DI rewrite was part of this stage.

## 5. Completion criteria

All criteria are satisfied:

- [x] Unauthenticated `/app` never mounts the workspace.
- [x] Logout preserves explicit unsaved-work confirmation and cancellation.
- [x] All account/workspace cache data is cleared before a new account starts.
- [x] Operations from the old session cannot write after logout, including delayed cross-tab work.
- [x] Device preferences persist only when explicitly classified as device-level.
- [x] Login A → logout → login B shows no data from A; concurrent different-account tabs are blocked.
- [x] A note edited through the authenticated GitHub workspace UI is visible in A's tree, then absent from B's tree and IndexedDB after logout, login and reload.
- [x] All five CI jobs are green on the implementation-validation commit. The final documentation-only commit also passed all five jobs.

Implementation validation: commit `23ee62daec9cf2942df3ee7e2b7d34197aa08434`, CI #977.  
Final documentation validation: commit `1c4f2b00099f540e6f92d940dec09b90641f3578`, CI #979.
Supplemental UI-level account-isolation regression: code commit `2f3ac20eaa5eb83d2d5b70a6a6de66bb43feb4ee`, CI #1026 (`49756050509`), all five jobs successful; 433 unit tests and 109 Chromium E2E tests passed.
