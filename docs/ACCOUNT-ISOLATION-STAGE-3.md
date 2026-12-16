# Stage 3 — Historical multi-account isolation proposal (superseded)

> **Superseded on 2026-12-15.** This document records the original proposal for simultaneous account-scoped databases. The approved product scope is now **one active GitHub account per browser origin**: log out, explicitly clear the active workspace cache, then log in to the other account. Do not implement the per-account database partitioning or account-switching architecture described below. The active plan and verified implementation are in [ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md](./ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md) and [ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md](./ACCOUNT-ISOLATION-STAGE-3-2-B-MIGRATION-MAP.md).

**Historical status at the time:** Stage 3.0 investigation complete; Stage 3.1 identity gate implemented. This status is not the current implementation plan.  
**Decision date:** 2026-12-15  
**Repository:** `servitantgit/GitNote`, `main`

## 1. Approved product decision

GitNote supports multiple GitHub accounts in the same browser origin. Each account has an independent workspace and independent local cache. Switching accounts must never expose another account's documents, metadata, open tabs, search results, manifests, Git baselines, or attachments.

Use the immutable numeric GitHub user ID as the account identity. Do not use login name, display name, email, repository owner, or token text as the account key. A renamed GitHub login must continue to resolve to the same local account partition.

The account identity must be verified from GitHub using the active session token before any account-scoped data is hydrated. A token alone is not a trusted account identity.

## 2. Scope and invariants

Account-scoped data includes:

- Markdown notes and drafts;
- binary document metadata and Blob bodies;
- note attachments;
- search index records and extracted text;
- VFS file/folder nodes;
- remote file baselines and branch manifests;
- workspace snapshots, repositories, tabs, active repository/tab;
- any persisted per-account remote sync metadata.

Global UI preferences may remain origin-scoped only when they contain no account, repository, document, or security-sensitive state. This must be verified field by field. The local workspace must also have a defined scope; it must not become an accidental cross-account sharing channel.

Required invariants:

1. Every account-specific read and write has an explicit, verified account scope.
2. No startup path reads legacy or another account's records before identity verification.
3. Two tabs authenticated as different users can coexist without seeing or mutating each other's workspace.
4. A logout/switch signal is account-specific. Logging out account A must not clear account B's session or cache.
5. In-flight asynchronous work started under account A cannot publish into account B's in-memory store after a switch.
6. Confirmed logout clears the current account's cached data and in-memory state after the existing unsaved-work confirmation. It must not clear another account's data or session. A later login rebuilds that account's workspace from GitHub using the existing remote-first/lazy-fetch behavior.
7. Unsaved changes must be explicitly resolved before leaving the current account session. They must not be silently moved into another account's workspace.
8. Repository identity must be account-scoped in local persistence even when two accounts access the same public repository. Remote GitHub owner/repository identity remains unchanged for API calls.

## 3. Architecture investigation before implementation

The current implementation has one Dexie database named `gitnote-local`. Account-independent primary keys and stores currently include:

- `workspaces`: the single `default` row;
- `notes`, `drafts`, `binaryDocuments`;
- `fileNodes`, `remoteFiles`, `remoteManifests`;
- `noteAttachments`, `searchDocuments`;
- `settings`.

The GitHub token is stored in `sessionStorage`, so it is tab-scoped. The logout lifecycle currently broadcasts a global logout signal. Startup loads notes, workspace, binary metadata and preferences before the application has established an account-scoped storage boundary. These are confirmed source-level findings, not a runtime reproduction of a cross-account leak.

Before choosing the migration mechanism, inventory every direct database access and every store wrapper. In particular, search for direct use of `database.*` outside storage adapters. Do not assume that changing only `database.ts` scopes the application.

## 4. Implementation sequence

### Stage 3.0 — Identity and storage-boundary design

- [x] Trace OAuth callback, token persistence, authenticated-user lookup, startup controller and logout flow end to end.
- [x] Identify the earliest point at which the numeric GitHub user ID is available and confirm that the current `GitHubUser` type omits it.
- [x] Inventory IndexedDB tables, representative direct database access paths, repository/document identity, search index, cache and cross-tab messages.
- [x] Compare shared account-partitioned tables with per-account Dexie databases; recommend one database per verified numeric GitHub user ID.
- [x] Classify current preferences and inspect the app import/startup boundary for a pre-hydration identity gate.
- [x] Define legacy-data quarantine: the existing unscoped `gitnote-local` database must never be auto-assigned to the first account.
- [x] Record the design and migration requirements before runtime changes.

**Evidence:** [ACCOUNT-ISOLATION-STAGE-3-INVESTIGATION.md](./ACCOUNT-ISOLATION-STAGE-3-INVESTIGATION.md).

### Stage 3.1 — Account identity gate

- [x] Resolve the authenticated GitHub user and stable numeric ID before mounting the workspace application.
- [x] Make startup fail closed when token or `/user` identity validation fails; provide retry/login recovery.
- [x] Persist the verified numeric ID in tab-scoped session storage and clear it with the token on logout.
- [x] Add unit tests for missing token, invalid numeric IDs, missing login, API failure, and renamed login with unchanged numeric ID.
- [x] Update GitHub-authenticated E2E mocks to return a valid `/user` response with numeric ID.
- [ ] Bind all startup async work to an account/session generation; discard late results after account switch or logout. This remains part of Stage 3.3 lifecycle work.

**Evidence:** identity gate in `src/main.tsx`, `src/infrastructure/github/github-account-identity.ts`; unit tests in `github-account-identity.test.ts`. CI run #904 (`49632035463`) on commit `92bfc6045d82d14168f67ce82f18403500b2d396`: all five jobs succeeded (unit, build, Chromium, Firefox, WebKit).

### Stage 3.2 — Persistence partitioning and migration

**Implementation plan:** [ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md](./ACCOUNT-ISOLATION-STAGE-3-2-PLAN.md). The post-gate source review confirmed that identity verification is not yet connected to the Dexie handle: `main.tsx` still imports the shared `database` singleton, and the authenticated `accountId` is not passed into storage. The unauthenticated `/app` route also still mounts `App`, so it must not be allowed to access account data or the legacy unassigned database.

- [x] Stage 3.2.a: add validated per-account Dexie factory and immutable account-bound session contract. CI run #907 on `3b21e3f6c628c3f58e3b9895ef1d8a4ce3479eb5` passed all five jobs.
- [ ] Add a bootstrap test proving no account DB is opened before identity verification.
- [ ] Route all account data stores through explicit sessions; apply account scope to notes, drafts, binary Blobs, attachments, search index, VFS, manifests, baselines and workspace snapshots.
- [ ] Ensure repository IDs and compound indexes cannot collide across account partitions.
- [ ] Keep account-neutral preferences global only after field-level review.
- [ ] Implement a non-destructive migration path for legacy unscoped records. Preserve an unassigned legacy partition until the user can safely associate or export it; do not leak it into a verified account by default.
- [ ] Make migration atomic and idempotent, with integrity checks and rollback/retry behavior.
- [ ] Test all storage APIs for missing account scope; fail closed rather than defaulting to a shared partition.

### Stage 3.3 — Session and cross-tab lifecycle

- [ ] Replace global logout broadcast with account-scoped session lifecycle messages.
- [ ] Ensure account A logout cannot clear account B's in-memory state, token, or IndexedDB partition.
- [ ] On account switch, guard unsaved content, invalidate pending saves/remote opens, reset the in-memory Zustand snapshot, and hydrate only the newly verified account partition.
- [ ] Test simultaneous tabs for same-account and different-account sessions, including logout, refresh, account switch, and stale async operations.

### Stage 3.4 — Security regression coverage and completion

- [ ] Add two-account/two-tab browser tests: A materializes a private document; B must not see it in tree, search, tabs, storage APIs, or direct document lookup.
- [ ] Verify same public repository opened by A and B has separate local state/baselines.
- [ ] Verify account A logout retains A's cache but does not touch B's cache/session.
- [ ] Verify login again as A restores A's own workspace; B remains independent.
- [ ] Verify legacy unscoped data is never exposed before explicit migration/association.
- [ ] Run unit tests, Chromium E2E, Firefox smoke, WebKit smoke and production build. Require all CI jobs green on the exact final commit.

## 5. Acceptance scenarios

| Scenario | Required result |
|---|---|
| A opens and materializes private file; B signs in in another tab | B cannot see or read A's file or metadata |
| A and B open the same public repository | Distinct local workspace/cache partitions |
| A renames GitHub login | Same numeric account ID and same A workspace |
| A logs out while B remains signed in | Only A session ends; B remains usable |
| A logs in again | A's workspace is rebuilt from GitHub; no B data is visible |
| A has unsaved edits and switches to B | Explicit save/discard/cancel decision; no silent cross-account transfer |
| Startup identity lookup fails | No account-scoped cache is hydrated |
| Old unscoped records exist | Kept isolated as legacy/unassigned until a deliberate migration path |
| A's old async fetch completes after switch to B | Result is discarded and cannot update B's store/cache |

## 6. Non-goals

- Do not change the visual design or repository picker UX unless required by the identity gate.
- Do not clear any other account's cache on logout; clear only the current account's data after the existing explicit unsaved-work confirmation.
- Do not use GitHub login name as a permanent account identifier.
- Do not change remote GitHub repository contents or clone/download full repositories.
- Do not combine account isolation with the HTML preview, Error Boundary, mutation-lock, or remote-only Working Tree stages.

## 7. Completion rule

Stage 3 is complete only when the acceptance scenarios are covered by automated tests and all required CI jobs are green on the same commit. A schema migration without end-to-end account/session isolation is not completion.
