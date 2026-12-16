# Stage 3.0 — Historical account-isolation investigation (superseded)

> **Superseded on 2026-12-15.** This investigation explored simultaneous multi-account storage and per-account Dexie databases. The user later approved a simpler single-active-account model. Keep this file as historical audit evidence only; do not follow its per-account database, parallel-session, or account-switching recommendations. The current implementation plan is [ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md](./ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md), with execution evidence in [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](./ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md).

**Date:** 2026-12-15  
**Repository:** `servitantgit/GitNote`, `main`  
**Historical status at the time:** Stage 3.0 investigation complete; Stage 3.1 identity gate implemented. Database partitioning was later explicitly rejected as unnecessary for the approved product scope.

## 1. Decision already approved

The product supports multiple GitHub accounts in the same browser origin. Each account gets an independent workspace and local cache. Stable account identity is the numeric GitHub user ID, not login name or token text.

The existing logout contract remains authoritative: after explicit unsaved-work confirmation, logout clears the current account's browser working data and token, but must never clear another account's data or session. Re-login reconstructs the workspace from GitHub using remote-first/lazy file loading.

## 2. Confirmed source findings

### 2.1 Authentication identity is not currently sufficient

- `src/infrastructure/github/github-client.ts`: `GitHubUser` currently contains `login`, `name`, and `avatar_url`, but omits GitHub's immutable numeric `id`.
- `GitHubClient.getAuthenticatedUser()` requests `/user` and casts the JSON response to `GitHubUser`; there is no runtime validation of the account identifier.
- `src/app/App.tsx`: an effect reads the tab-scoped token and asynchronously calls `getAuthenticatedUser()` only to populate the account UI. It does not gate startup or storage hydration.
- `src/app/hooks/useApplicationController.ts` starts `initializeApplicationWorkspace()` independently. Thus current startup can hydrate the shared database before the authenticated account identity has been resolved.
- `src/main.tsx` consumes the OAuth token from the URL fragment into `sessionStorage`, then mounts the application. No `/user` identity gate exists before mounting.

### 2.2 Persistence is a single unpartitioned database

`src/infrastructure/storage/database.ts` creates one Dexie database named `gitnote-local`. Its tables are:

| Table | Current key / relevant indexes | Account partition |
|---|---|---|
| drafts | primary `id`; `repositoryId`, `path`, `updatedAt` | none |
| notes | primary `id`; `repositoryId`, metadata indexes | none |
| workspaces | primary `id`; application uses fixed key `default` | none |
| fileNodes | primary `id`; repository/path compound indexes | none |
| binaryDocuments | primary `id`; `repositoryId`, metadata indexes | none |
| searchDocuments | primary `id`; `documentType`, `sourceUpdatedAt`, multi-entry `grams` | none |
| settings | primary `id`; application uses fixed key `default` | mixed device preferences; requires field-level review |
| noteAttachments | primary `id`; `noteId`, `createdAt` | none |
| remoteFiles | primary `id`; `repositoryId`, `path`, `documentId` | none |
| remoteManifests | primary `id`; `repositoryId`, `branch`, `headSha`, `capturedAt` | none |

The database has versions 1–12. Version 5 migrates existing notes into VFS nodes, but no account ownership metadata is added in any version.

### 2.3 Direct table access is widespread

The storage module exports a global `database` instance. Application and feature modules import it directly, not only through repository-scoped storage adapters. Confirmed direct consumers include:

- `src/app/App.tsx`: remote baselines, attachment counts and multiple repository workflows;
- `src/infrastructure/storage/local-working-tree.ts`;
- `src/infrastructure/github/commit-working-tree.ts`;
- `src/infrastructure/storage/remote-workspace-conflicts.ts`;
- `src/infrastructure/storage/local-workspace-file-system.ts`;
- `src/infrastructure/storage/local-workspace-image-resolver.ts`;
- `src/infrastructure/storage/remote-manifest-store.ts`;
- `src/infrastructure/storage/local-document-source.ts`;
- `src/infrastructure/storage/local-note-attachment-store.ts`;
- `src/modules/search/search-service.ts`.

Many access paths use primary-key operations such as `get(id)`, `put(record)`, `toArray()`, `count()`, and unfiltered index queries. Adding an `accountId` property to records alone would not isolate these paths. Every query and transaction would need a correct account filter, including search-index cleanup and cross-table cascades.

### 2.4 Session lifecycle is tab-scoped in one part and global in another

- `src/infrastructure/github/github-session.ts` stores the OAuth token in `sessionStorage`, which is tab-scoped.
- The same module broadcasts a payload containing only `{ type: 'logout' }` over a shared BroadcastChannel and localStorage fallback.
- `src/main.tsx` handles that global signal by clearing the current tab token, closing the database and redirecting.
- `src/infrastructure/storage/logout-cleanup.ts` clears every table except `settings` from the one shared database and deletes app-owned Cache Storage entries.
- This is consistent with the previous single-session assumption but is incompatible with independent account tabs.

### 2.5 Workspace identity is repository-based, not account-based

- `githubBranchWorkspaceId(owner, repository, branch)` keys a workspace by normalized owner/repository/branch only.
- `WorkspaceRepository`, `DocumentMeta`, `WorkspaceSnapshot`, VFS nodes, baselines and manifests do not carry a GitHub account ID.
- Two accounts opening the same public repository therefore address the same local repository identity and records in the current shared database.

### 2.6 Search index has a particularly important cross-account hazard

`src/modules/search/search-service.ts` reads and writes the global search table. Index synchronization computes source IDs from the currently supplied notes and binary metadata, then deletes every indexed ID not present in that set. With a shared table, one account's index rebuild could delete another account's search records; without a strict account partition, results can also leak across accounts.

## 3. Architecture options

### Option A — One shared Dexie database with account columns and compound keys

Advantages:
- one database connection and migration stream;
- shared device preferences are straightforward.

Disadvantages:
- every record, primary key, index, query, transaction and cleanup cascade must include account scope;
- direct `database.*` access is widespread, including unfiltered primary-key reads and global scans;
- one forgotten filter can expose another account's documents or allow destructive cross-account updates;
- changing all table primary keys to compound keys is a broad schema and API migration;
- same public repository must still get distinct local IDs or every repository-based query must include account ID.

**Assessment:** possible, but the current code shape makes omission risk high. Do not choose this merely to avoid a database lifecycle refactor.

### Option B — Separate Dexie database per numeric GitHub user ID

Advantages:
- IndexedDB itself enforces a hard storage namespace boundary between accounts;
- existing primary-key reads, global scans, search cleanup and table transactions remain naturally account-local;
- two tabs can open separate database names concurrently;
- same public repository can have independent local records and baselines per account;
- logout can clear only the active account's database.

Disadvantages:
- current global `database` singleton must become a session-bound database handle;
- app startup and every storage import must use the handle only after identity verification;
- device-level settings need a separate origin-scoped store/database or explicit account-independent storage boundary;
- migrations must handle each account database plus the old unscoped database;
- database handles must not be dynamically redirected while asynchronous operations are in flight.

**Assessment:** recommended. It gives a stronger default isolation boundary and minimizes the number of query-level account filters required.

## 4. Recommended target design

Adopt **one Dexie database per verified numeric GitHub user ID**, with a separate small origin-scoped database for device-only preferences if those preferences are confirmed to be account-neutral.

1. Extend `GitHubUser` with `id: number`; validate that `/user` returns a positive safe integer before opening any account database.
2. Introduce an explicit bootstrap sequence: read token → call GitHub `/user` → validate numeric ID → select/open that account's Dexie database → mount/hydrate the workspace. If identity cannot be verified, do not hydrate account data.
3. Replace the unqualified global database singleton with an explicit database-session boundary. A tab binds to one immutable account database handle for the lifetime of that authenticated app session. Do not implement a mutable global "current account" pointer that can change underneath in-flight operations.
4. Keep each tab's token and selected account in its own session. Two tabs can therefore authenticate as different accounts and open different database names concurrently.
5. On account switch, use the existing guarded logout/redirect/re-authentication lifecycle rather than swapping the database handle in a live React tree. Invalidate pending save/open operations before closing the current handle.
6. Make logout notification account-specific. A logout message for account A must not clear account B's token, close B's database, or redirect B's tab.
7. Keep origin-scoped settings only after classifying every setting field. Any account, repository, document, editor-tab or account security state belongs in the account database.
8. Treat the existing `gitnote-local` database as **legacy/unassigned**. Never automatically attach its contents to the first GitHub account that logs in. Preserve it read-only or in a quarantined legacy database until a deliberate user-facing transfer/export migration is designed.
9. Account-specific DB names must be derived only from validated numeric IDs, e.g. `gitnote-account-<id>`; never include login, token or user-provided strings.

## 5. Migration and compatibility requirements

- Existing unscoped `gitnote-local` records have no reliable owner. Their ownership cannot be inferred from repository owner, repository ID, or current token.
- Do not copy all legacy records into the first authenticated account database.
- Keep the legacy database intact during initial account-isolation rollout. A separate migration/transfer experience must let the user inspect/export/import legacy content into a selected account or preserve a local recovery path.
- Preserve the existing Dexie schema history for account databases. New per-account databases should be created using the same schema version and stores, while the legacy database remains readable for recovery.
- Do not silently drop old `settings`; first determine which fields are device preferences and which are account/workspace preferences.
- Test upgrade from an existing version-12 unscoped database and clean install independently.

## 6. Required implementation order

1. **Identity gate:** add and validate numeric GitHub user ID; block workspace hydration until it is known.
2. **Database factory/session boundary:** create/open per-account database instances; remove implicit singleton use and make all storage consumers receive the session-bound handle.
3. **Account-aware app bootstrap:** resolve identity before importing/mounting storage-dependent app workflows; bind one account handle to the tab session.
4. **Account-specific lifecycle:** logout messages, cleanup, pending async operations and close behavior scoped to numeric account ID.
5. **Legacy quarantine:** preserve old unscoped database; no automatic ownership assignment.
6. **Cross-account regression tests:** two browser contexts/tabs with different GitHub users, same public repository, private materialized content, search index, logout and stale async work.
7. **Full CI:** unit tests, Chromium E2E, Firefox smoke, WebKit smoke and production build green on the exact final commit.

## 7. Follow-up checks completed during Stage 3.0

### Settings classification

`src/modules/settings/preferences.ts` contains both device-level presentation preferences and workspace/session behavior:

- Candidate origin-scoped device preferences: `theme`, `density`, `editorFontSize`, `lineWrapping`, `lineNumbers`, `outlineOpenByDefault`, `minimapOpenByDefault`, `rememberSidebarState`, `sidebarOpen`.
- Account/workspace-scoped preference: `restoreTabs`, because it controls restoration of an account's open workspace tabs.

This is a proposed split based on current field semantics; implementation must add tests proving that device-level preferences remain consistent across accounts while `restoreTabs` and any future workspace state remain isolated. The separate `gitnotes-sidebar-width` localStorage key is layout-only and can remain origin-scoped. OAuth token and repository-picker pending flag remain tab-scoped in `sessionStorage`.

### App import/bootstrap boundary

`src/main.tsx` statically imports `App`, but the inspected storage modules construct the Dexie instance without opening it at module evaluation. Startup data reads occur from `useApplicationController`'s effect after `<App />` mounts. This supports a bootstrap gate in `main.tsx`: resolve `/user` and validate its numeric ID before rendering `<App />`. The implementation must still test that no storage query is triggered before the gate resolves, including invalid-token and failed-network cases.

## 8. Remaining implementation risks / open questions
- **Test architecture:** current E2E helpers assume a single database name and direct database import. Adapt test setup to create account-specific databases and seed two accounts without weakening existing assertions.
- **Shared local workspace:** the current `local-workspace` is transitional implementation state, not the approved product end state. Its records must still be partitioned/quarantined during migration; do not treat it as an account-neutral shared workspace.
- **Service worker/cache storage:** Cache Storage cleanup currently deletes every app-prefixed cache. If account-specific Cache Storage entries are introduced, their names and cleanup must be scoped by account. No current service worker is registered.
- **GitHub user ID availability:** current `GitHubUser` interface omits `id`; update API types and mocks when implementing Stage 3.1.

## 9. Stage 3.1 implementation result

The identity gate is now implemented:

- `src/infrastructure/github/github-account-identity.ts` resolves `/user` and validates a positive safe-integer numeric ID, non-empty login, and expected profile field types.
- `src/main.tsx` prevents the authenticated workspace `App` from mounting until identity verification succeeds. Failure remains closed and exposes retry/login recovery.
- The verified numeric ID is stored in tab-scoped `sessionStorage` under the shared account-ID key; token cleanup also removes that key.
- Unit tests cover missing token, valid ID, malformed IDs, missing login, renamed login with stable ID, and API failure.
- GitHub-authenticated E2E mocks were updated to provide `/user` responses containing numeric IDs.

**CI evidence:** run #904 (`49632035463`) for commit `92bfc6045d82d14168f67ce82f18403500b2d396`; all five jobs succeeded: unit tests, production build, Chromium E2E, Firefox smoke, and WebKit smoke.

**Scope limitation:** this gate verifies the identity before the workspace app mounts, but it does not yet select a per-account Dexie database. The existing storage partitioning and global logout lifecycle remain unresolved. Do not treat Stage 3 account isolation as complete.

## 10. Stage 3.0 conclusion

The strongest practical choice for the current codebase is **one Dexie database per verified GitHub numeric user ID**, plus a separately reviewed origin-scoped settings store. A shared table schema with account filters is technically possible but creates a large class of omission-sensitive access paths across direct IndexedDB consumers.

No runtime changes were made during this investigation. The next implementation step is Stage 3.2: introduce an immutable account-bound database session/factory and route every storage consumer through it. First inventory current database construction/imports on the post-gate HEAD, define the smallest safe migration boundary, and add tests proving no account database is opened before identity verification. Preserve `gitnote-local` as legacy/unassigned; never auto-assign its records. Settings classification and the app import/bootstrap boundary have been inspected; their conclusions and test requirements are recorded above. Runtime implementation has not started.
