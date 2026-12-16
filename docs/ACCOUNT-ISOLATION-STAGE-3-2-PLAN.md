# Stage 3.2 — Single-active-account session lifecycle

**Status:** Stage 3.2 complete. Implementation and CI evidence are recorded in [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md).  
**Verified implementation commit:** `23ee62daec9cf2942df3ee7e2b7d34197aa08434`; CI #977 passed all five jobs. Documentation follow-up `430313ec0ded1e9e5d11b53cc313264e1cf0aaeb` also passed CI #978.  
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

- GitHub identity verification exists before the authenticated workspace is rendered when a token is present.
- The app uses the shared `gitnote-local` database and module-level storage services.
- Logout checks unsaved document and binary state, pending operations, attachments and Working Tree changes; after explicit confirmation it invalidates some work, broadcasts logout, clears app-owned browser data, removes credentials, closes the database and redirects.
- The cleanup retains the entire `settings` table, although it contains both device presentation preferences and workspace/account state. This requires field-level classification.
- The global logout signal reaches other open tabs.
- A route defect remains: `/app` without a token currently renders `App`. This must be corrected so unauthenticated access cannot mount workspace storage code.
- The existing invalidation covers pending document saves and remote opens; all other async write paths still need an audit for late writes after logout.

## 4. Scope and implementation order

See the migration map for the detailed checklist. The required order is:

1. Enforce the authenticated route boundary.
2. Make logout a hard session boundary and prevent late writes.
3. Verify complete workspace/cache cleanup and classify preferences.
4. Remove unused multi-account database/session scaffolding.
5. Add login A → logout → login B and deferred-operation regression tests, then require green full CI.

No editor redesign, remote-first loading change, Git workflow rewrite, Zustand refactor or general DI rewrite is part of this stage.

## 5. Completion criteria

Stage 3.2 is complete only when:
- unauthenticated `/app` never mounts the workspace;
- logout preserves the existing explicit unsaved-work confirmation;
- all account/workspace cache data is cleared before a new account starts;
- operations from the old session cannot write after logout;
- device preferences persist only when explicitly classified as device-level;
- login A → logout → login B shows no data from A;
- all required CI jobs are green on the exact completion commit.

The prior multi-account isolation criteria, including parallel account DB tests, are no longer completion requirements.
