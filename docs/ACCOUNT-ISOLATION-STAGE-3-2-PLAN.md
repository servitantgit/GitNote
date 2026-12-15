# Stage 3.2 — Account-bound persistence and legacy-data boundary

**Status:** source review and Stage 3.2.a database factory/session contract implemented; full consumer migration not started. The factory/session change is covered by CI run #907 (all five jobs green).  
**Reviewed HEAD:** `1cc9dc81b80ab48693c0079b2a47da925a7bf540`  
**Repository:** `servitantgit/GitNote`, `main`  
**Approved product decision:** separate workspace/cache per verified numeric GitHub user ID.

**Stage 3.2.b migration map:** [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md). This records the verified runtime dependency inventory and the safe adapter/composition/bootstrap migration order. No runtime consumer has been migrated yet.

## 1. Post-Stage-3.1 findings

The identity gate is implemented, but it does not yet isolate storage. The following are confirmed in the reviewed source:

1. `src/main.tsx` statically imports `database` from `src/infrastructure/storage/database.ts` for logout handling.
2. `database.ts` still constructs one global `GitNotesDatabase` named `gitnote-local`. Its tables include drafts, notes, workspaces, VFS nodes, binary documents, search documents, settings, attachments, remote baselines and manifests.
3. The identity gate verifies the numeric GitHub user ID and writes it to tab-scoped `sessionStorage`, but `<App />` receives no identity/database session. The global database singleton does not use that ID.
4. The logout signal remains global (`{ type: 'logout' }`), and the main entry listener clears the current tab token and closes the shared database. The actual account-scoped lifecycle is still pending Stage 3.3.
5. The `/app` route with no token still mounts `<App />`. That means the account identity gate can be bypassed for the current unscoped local workspace. Under the approved cloud-workspace contract, an unverified tab must not hydrate account-scoped data or open the legacy unassigned cache.
6. The existing database module is imported directly by multiple application and infrastructure modules. Changing only the database name or adding an account ID to records will not create isolation.

The verified identity gate therefore closes the startup race for authenticated app mounting, but **it is not an account storage boundary**. Do not describe multi-account isolation as implemented yet.

## 2. Storage consumers to migrate

The current database module exports both the global Dexie instance and convenience stores. The source inventory identifies direct consumers in:

- `src/main.tsx` — database close on session lifecycle;
- `src/app/App.tsx` — direct persistence workflows;
- `src/infrastructure/storage/logout-cleanup.ts`;
- `src/infrastructure/storage/local-working-tree.ts`;
- `src/infrastructure/github/commit-working-tree.ts`;
- `src/infrastructure/storage/remote-workspace-conflicts.ts`;
- `src/infrastructure/storage/local-workspace-file-system.ts`;
- `src/infrastructure/storage/local-workspace-image-resolver.ts`;
- `src/infrastructure/storage/remote-manifest-store.ts`;
- `src/infrastructure/storage/local-document-source.ts`;
- `src/infrastructure/storage/local-note-attachment-store.ts`;
- `src/modules/search/search-service.ts`.

Also inventory every import of `draftStore`, `noteStore`, `workspaceStore` and `settingsStore`, plus indirect services that retain database-dependent closures. The list above is a starting inventory, not permission to assume there are no other consumers.

## 3. Target boundary

Use a database factory keyed only by a validated positive safe-integer GitHub user ID:

- account DB name: `gitnote-account-<numeric-id>`;
- each authenticated tab obtains one immutable account database session after `/user` verification;
- services and stores receive that session-bound handle explicitly, rather than importing a mutable global current-account singleton;
- the handle is never redirected to another account while async work is pending;
- account DB close/cleanup operates only on the current session's handle and database name.

Keep the old `gitnote-local` database as **legacy/unassigned**. Do not rename it into the first account DB, copy it automatically, or expose its records in a verified account. Migration/export/association must be a separate deliberate user flow with its own acceptance tests.

Device-only preferences require a separate origin-scoped store only after a field-by-field classification. The current `settings` row mixes device presentation preferences with `restoreTabs`, which is workspace/account state. Do not copy the whole settings row into a shared database.

## 4. Bootstrap and unauthenticated route contract

1. Read the tab-scoped OAuth token.
2. If a token exists, verify `/user` and numeric ID.
3. Only after successful verification, open `gitnote-account-<id>`.
4. Bind the database session to the tab and mount the workspace app.
5. If token is absent or identity verification fails, do not mount storage-dependent workspace code. Show the public sign-in surface or a clear authentication-required state.
6. Ensure no store query, Dexie open, hydration, migration or cache cleanup for account data occurs before step 3.
7. Keep origin-scoped device preferences separate from account workspace data; loading those preferences must not cause legacy/account DB access.

This is consistent with the approved product direction: IndexedDB is a temporary cache of a cloud workspace, not a standalone local-first workspace. The current unauthenticated local-workspace route is transitional and cannot be used as an escape hatch into the unassigned legacy database.

## 5. Implementation stages

### 3.2.a — Database factory and session contract

- [x] Introduce a factory that validates numeric IDs and returns a Dexie instance with the existing schema versions/stores under the account-specific database name.
- [x] Preserve the existing schema history (versions 1–12) for newly created account databases.
- [x] Keep the existing `gitnote-local` database explicitly separate as legacy/unassigned.
- [x] Add unit tests for deterministic database naming, invalid IDs, distinct account handles and immutable session binding.
- [ ] Add a bootstrap test proving no account DB is opened before identity verification.
- [ ] Route runtime consumers through explicit sessions. The factory/session API is not yet used by App or storage services.

**Implementation:** `createAccountDatabase()` and `createAccountDatabaseSession()` in `src/infrastructure/storage/database.ts`. The session object is frozen and owns one Dexie handle. This is a foundation only; no current consumer has been migrated.

### 3.2.b — Explicit dependency propagation

- Replace imports of the global `database` and singleton store objects with explicit session-bound storage dependencies.
- Migrate one coherent boundary at a time: document/draft stores, workspace/VFS, binary/attachments, remote baseline/manifests, search index, Working Tree/commit and logout cleanup.
- Avoid a mutable module-level `currentDatabase` pointer; it can redirect in-flight async operations across accounts.
- Keep domain/application layers independent of Dexie types where practical. Do not turn this stage into a broad unrelated architecture rewrite.
- Add tests for every migrated consumer and its failure path.

### 3.2.c — Legacy quarantine and preferences

- Keep `gitnote-local` intact and inaccessible to normal account workspace services.
- Define a later explicit legacy export/import flow; do not silently migrate records with unknown ownership.
- Split account/workspace preferences such as `restoreTabs` from device-only appearance preferences.
- Test fresh install, existing version-12 legacy DB, account DB creation and browser restart.

### 3.2.d — Integration and completion gate

- Test two account DBs in parallel, including identical repository owner/name/branch and overlapping document IDs.
- Verify search rebuild and cleanup in account A cannot read/delete account B's records.
- Verify attachment lookup, remote manifest, baseline, VFS and workspace restore are partition-local.
- Verify a tab without a token cannot access either account DB or legacy DB.
- Verify all required CI jobs are green on the exact final commit before starting Stage 3.3.

## 6. Required invariants and regression cases

- Invalid/missing identity never selects a database.
- Account A and B have different database names and independent records, including for the same public repository.
- No service silently falls back to `gitnote-local`.
- Legacy records remain intact and unassigned.
- Search index rebuild/delete is confined to the selected account database.
- Closing or cleaning account A cannot close or clear account B's database.
- Device preferences remain available across account sessions only when explicitly classified as device-level.
- `restoreTabs`, repository registrations and all document state remain account-scoped.
- A late async result from account A cannot write through a database handle for account B.

## 7. Non-goals

- Do not implement the complete account-scoped logout broadcast in this stage; that is Stage 3.3, but the new database API must make scoped close/cleanup possible.
- Do not build the legacy-data import/export UI in this stage.
- Do not change editor UI, repository picker behavior, GitHub remote content or remote-first lazy loading.
- Do not mix in the unrelated HTML preview, Error Boundary, mutation coordination or remote-only Working Tree audit items.

## 8. Completion rule

Stage 3.2 is complete only when all account-specific persistence consumers use an explicit immutable account-bound database session, legacy data remains quarantined, and the account-partition regression suite plus all required CI jobs pass on the same commit. A database factory alone is not completion.
