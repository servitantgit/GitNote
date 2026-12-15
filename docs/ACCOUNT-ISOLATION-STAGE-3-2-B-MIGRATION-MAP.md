# Stage 3.2.b — Explicit account-session migration map

**Status:** source inventory complete; runtime migration not yet started.  
**Reviewed main HEAD:** `3a282f27b0570897ae7411986e75c925d4ab9bcb`  
**Approved boundary:** one immutable `AccountDatabaseSession` per verified numeric GitHub user ID. No mutable global current-account pointer.  
**Parent plan:** [ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md](ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md)

## 1. Confirmed current composition problem

The factory and immutable session API exist in `database.ts`, but runtime still uses the legacy singleton:

- `main.tsx` imports the global `database` only to close it on logout; identity verification stores the numeric ID but does not create/pass a session.
- `App.tsx` imports the legacy `database`, singleton `settingsStore` and `workspaceStore`, singleton `documentSource`/`binaryDocumentSource`, and multiple singleton storage services directly at module scope.
- `useWorkspaceSession.ts` persists through the singleton `workspaceStore`.
- `LocalIndexedDbDocumentSource`, `LocalIndexedDbBinaryDocumentSource`, `readWorkingTree`, and search operations close over the global database.
- Other infrastructure modules directly import the singleton: logout cleanup, remote manifest store, remote workspace conflict resolver, local note attachments, local workspace image resolver, local workspace file system, GitHub Working Tree commit, and remote repository inspection.
- Search-index functions directly query global `searchDocuments`; merely injecting a document source would not isolate search reads, updates or deletes.

This means passing a session to `App` alone would create a false sense of isolation while many reads/writes continued against `gitnote-local`. That partial migration must not be shipped as account isolation.

## 2. Runtime dependency inventory

| Boundary | Current global dependency | Required migration |
|---|---|---|
| Bootstrap/logout | `main.tsx` → `database.close()` | Create the session only after /user verification; pass the exact session into App; close that exact session on lifecycle events. |
| Workspace snapshot | `useWorkspaceSession.ts` → `workspaceStore` | Bind workspace persistence to the injected database. |
| Preferences | `App.tsx` → `settingsStore` | Bind account/workspace preferences to account DB; split device-only preferences separately in Stage 3.2.c. |
| Text/binary documents | `local-document-source.ts` singleton instances | Construct source adapters with the session database; do not retain a mutable current DB. |
| VFS operations | `local-workspace-file-system.ts` | Construct file-system adapter per session and inject it into consumers. |
| Attachments | `local-note-attachment-store.ts` | Construct attachment store per session; preserve note ownership checks. |
| Remote manifests/baselines | `remote-manifest-store.ts`, `remote-repository-inspection.ts` | Bind manifest and baseline reads/writes to the same session. |
| Conflict resolution/images | `remote-workspace-conflicts.ts`, `local-workspace-image-resolver.ts` | Inject the same session-bound VFS/document/manifest dependencies. |
| Working Tree/commit | `local-working-tree.ts`, `commit-working-tree.ts` | Pass the same session to planning, reads and post-commit baseline updates. |
| Search | `search-service.ts` | Inject session-bound document sources and search table; all candidate scans, stale-entry deletes and rebuilds must remain account-local. |
| Logout cleanup | `logout-cleanup.ts` | Accept the exact session; clear only its account DB and app-owned account caches. Do not retain the old global cleanup path. |

## 3. Safe migration order

### 3.2.b.1 — Storage adapter constructors

1. Keep the existing exported legacy singleton only for tests/legacy quarantine; do not let authenticated runtime import it.
2. Refactor low-level adapters to accept a `GitNotesDatabase` (or narrower table interface where that materially improves tests): document sources, workspace file system, attachment store, manifest store, image resolver and conflict resolver.
3. Replace module-level singleton instances with explicit factories. Factories must capture the supplied DB handle once.
4. Add tests that instantiate two account DBs with overlapping IDs and prove reads/writes/removes in one adapter cannot affect the other.
5. Keep existing adapter behavior and transaction boundaries unchanged.

### 3.2.b.2 — Application storage composition

1. Add one composition function that receives an immutable `AccountDatabaseSession` and returns all session-bound storage adapters/stores.
2. Pass the resulting dependency bundle into `App` from the verified bootstrap gate.
3. Migrate `useWorkspaceSession` and all App workflows to that bundle.
4. Remove all authenticated-runtime imports of `database`, `workspaceStore`, `settingsStore`, and module-level storage service instances.
5. Do not create the bundle from an account ID read later from mutable sessionStorage; the session object passed at mount is the binding.

### 3.2.b.3 — Git/search workflows

1. Pass the same session-bound dependencies through remote inspection, manifest refresh, conflict resolution, Working Tree planning and commit execution.
2. Make search indexing/query APIs accept the session-bound search table and document sources. Verify stale-entry cleanup is scoped too, not only result reads.
3. Ensure asynchronous callbacks retain the originating bundle/session. They must never look up a global "active account" after awaiting network or file operations.

### 3.2.b.4 — Bootstrap and legacy boundary

1. In `main.tsx`, after successful identity verification, create exactly one session for that numeric ID and mount App with that session.
2. The no-token path must not mount storage-dependent App or open `gitnote-local`. The current local-workspace entry is transitional and conflicts with the approved cloud-workspace contract; preserve the legacy DB untouched and unassigned.
3. Logout closes/cleans only the session owned by that tab. Account-scoped cross-tab signaling is completed in Stage 3.3.
4. Add a test proving no Dexie account/legacy DB is opened before identity verification and no unauthenticated route accesses legacy records.

## 4. Invariants and evidence required per slice

- No runtime storage service silently imports the legacy singleton.
- The same immutable session flows through all services involved in one user action.
- A deferred operation started with session A continues to use DB A after another tab logs in as B.
- Two DBs with identical repository IDs and document IDs remain independent.
- Search rebuild/delete and logout cleanup cannot enumerate or delete another account's records.
- Failure paths leave the correct account's dirty/cache state intact.
- All existing behavior tests remain meaningful; do not replace assertions with implementation-only mocks.

## 5. Current status

- [x] Source inventory across the App composition root and direct storage consumers.
- [x] Confirmed why a one-line session prop or a mutable database selector is unsafe.
- [ ] Adapter constructor/factory migration.
- [ ] Application storage composition and dependency injection.
- [ ] Git/search workflow migration.
- [ ] Bootstrap gate passes the immutable session and blocks unauthenticated storage access.
- [ ] Two-account isolation regression suite.
- [ ] Full CI green on the exact Stage 3.2 completion commit.

No runtime behavior was changed by this investigation document.
