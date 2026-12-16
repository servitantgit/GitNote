# Stage 3.2.b — Single-active-account session lifecycle

**Status:** revised scope approved; Stage 3.2.b.1 complete; Stage 3.2.b.2 session-generation fence implemented and awaiting CI.  
**Reviewed main HEAD:** `ee3cf1e601a9d0843fd7b91cb89a61a5cd533333` (before the current session-fence change)  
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
- [ ] Audit every asynchronous workflow that can write to IndexedDB or Cache Storage after a network await.
- [x] Dexie instances capture an origin-wide session generation. Logout advances it synchronously; every Dexie write hook and every GitHub API request rejects work from an older generation.
- [x] Session-generation validation now covers all Dexie write paths and GitHub requests, in addition to the existing autosave and remote-open invalidation.
- [x] The shared generation is stored in origin-scoped localStorage, so another tab's stale database handle is fenced even before its BroadcastChannel/storage logout notification is processed.
- [ ] Keep the existing unsaved-work confirmation and error handling. A cleanup failure must not silently clear credentials or claim logout succeeded.
- [x] Added unit and Chromium E2E regression tests for stale database handles and a deferred write from another tab with logout notifications deliberately suppressed.

### 3.2.b.3 — Verify cleanup and preference boundaries
- [ ] Enumerate every Dexie table and app-owned browser cache; verify all account/workspace data is cleared.
- [ ] Classify each `settings` field. Retain only genuinely device-level preferences; clear workspace/account preferences such as tab restoration.
- [ ] Verify logout does not modify GitHub repositories or remote content.
- [ ] Add tests for documents, binary files, attachments, search records, VFS nodes, manifests, baselines, workspace snapshot and preferences.

### 3.2.b.4 — Remove superseded multi-account scaffolding
- [ ] Search all runtime and test references to `createAccountDatabase`, `createAccountDatabaseSession`, `createLocalDocumentSources` and `createLocalWorkspaceImageResolver`.
- [ ] Remove unused account-specific database/session factories and unused adapter factories if they have no required consumer.
- [ ] Keep the existing working storage behavior and legacy singleton; do not rewrite adapters just to pass a database handle.
- [ ] Remove or rewrite tests whose only purpose is proving parallel account database isolation.
- [ ] Update documentation so it describes one active account and logout/login, not multi-account partitioning.

### 3.2.b.5 — Completion gate
- [ ] Add end-to-end coverage for login A → use workspace → logout/clear → login B → verify no A data is visible.
- [ ] Add a deferred old-session write regression test.
- [ ] Verify same-account refresh/relogin behavior and device preference persistence.
- [ ] Run all unit tests, production build, Chromium, Firefox smoke and WebKit smoke.
- [ ] Mark the stage complete only on a green CI run for the exact final commit.

## 5. Guardrails

- Do not alter the editor, remote-first loading, GitHub repository behavior or document formats as part of this stage.
- Do not turn this into a general dependency-injection or Zustand refactor.
- Do not delete the legacy database or user data without an explicit migration decision.
- Do not claim that logout/login isolation is complete until the route boundary, cleanup and late-operation tests pass.
- If an existing behavior already satisfies a requirement, preserve it and add/retain a test instead of rewriting it.

## 6. Current verified evidence

- Last commit at review: `1d52d1cf9bb5c867ec9f12e79f2403398375c999`.
- GitHub Actions CI run `#918` for that commit: completed successfully.
- The image-resolver test added in the last slice tests an injected fake database handle; it is a unit test, not a real IndexedDB integration test.
- Stage 3.2.b.1 is complete. Stage 3.2.b.2 code and regression coverage are implemented in the current change; it is not marked complete until all CI jobs are green for its commit.
