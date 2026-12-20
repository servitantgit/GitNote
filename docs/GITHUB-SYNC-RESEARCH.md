# GitHub synchronization research and implementation plan

Last reviewed: 2026-12-20
Authoritative branch: `main`
Repository: `servitantgit/GitNote`
Reference implementation: `servitantgit/MD-Editor` (`main`, read-only; never modify it)

## Current verified status — 2026-12-20

- **Autosave dirty-generation race (A-01): closed.** `useDocumentSave.ts` captures a per-document generation before flush and calls `onSaved` only if no newer edit advanced that generation. Deferred-promise tests cover body/title edits and failure/retry paths.
- **GitHub mutation coordination (A-05): closed.** Mutations use cross-tab coordination with an atomic IndexedDB lease fallback; commit-pipeline locks are repository/branch scoped and mutative HTTP requests also use origin-wide pacing. Two-tab E2E covers Web Locks and the fallback.
- **Remote-only Working Tree (A-07): closed on main.** The active implementation plan and Stage 7 record contain completion evidence. Do not resume it from the historical pending notes below.
- **Still pending in this synchronization research document:** commit snapshot/response validation (Step 3), conflict and uncertain-result recovery (Step 4), stale-response/session isolation audit (Step 5), and request-count/cache measurements (Step 6). These are separate from the completed remote-only Working Tree implementation.

## Purpose

This document is the working record for comparing Git/GitHub synchronization in GitNotes with the proven implementation in MD-Editor. It is both the research record and the ordered implementation plan. Update it whenever code is inspected, a finding is confirmed or rejected, a step changes status, or a regression test is added.

The governing rule is: **inspect MD-Editor before designing or changing GitNotes synchronization. Preserve GitNotes mechanisms that provide stronger guarantees; reproduce MD-Editor behavior where it is more complete or safer. Do not invent a third workflow without evidence that both existing implementations are insufficient.**

Do not treat this document as proof that an item is implemented. Status labels below distinguish observations, hypotheses and work still required.

## Scope and invariants

The comparison covers:
- local draft persistence and autosave;
- explicit document Save versus batch Working Tree Commit;
- request serialization and concurrent mutations;
- branch HEAD and file SHA validation;
- snapshot handling when the user edits during an in-flight request;
- stale-response/session protection;
- repository tree, manifest and blob loading;
- commit history refresh;
- request counts, caching and rate-limit behavior;
- conflict and ambiguous-network-failure handling.

Product invariants:
1. No automatic Git commit or push while typing. Local draft persistence and explicit remote publication are separate.
2. Every remote mutation is scoped to an explicit repository and branch.
3. Never overwrite an external branch update silently. Preserve compare-and-swap/expected-HEAD protection.
4. Never mark newer edits as saved merely because an older snapshot finished saving.
5. A response from an old tab, repository, branch or session must not mutate the current state.
6. On an ambiguous commit result, retain local changes and inspect remote history/state before retrying. Do not blindly repeat a mutation that may already have succeeded.
7. Minimize GitHub requests without weakening freshness or conflict guarantees.
8. MD-Editor is a reference only. Do not modify its source or deployment.

## Compared implementations

### MD-Editor: observed behavior

The inspected reference files include:
- `js/autosave.js`
- `js/commit-ui.js`
- `js/commit-history-ui.js`
- `js/app.js`
- related GitHub client and tests.

Observed design characteristics:
- Local draft autosave is separate from GitHub publication. The autosave path debounces local draft writes (the current implementation uses a 400 ms delay) and maintains explicit dirty/pushing state.
- Remote publication is user-triggered through Save/Commit; typing does not create GitHub commits.
- The commit orchestration takes a snapshot of the Working Tree changes before sending the commit request.
- It validates the returned commit SHA and verifies that each committed path has a returned blob SHA. Missing or duplicate file SHAs are treated as an invalid commit response.
- After remote success, tree refresh is best-effort. The committed blob SHAs from the commit response are authoritative; it does not rely on a possibly lagging tree response to establish the just-written file versions.
- Draft cleanup/rebase is conditional on the exact text snapshot that was committed. A newer local draft must not be deleted as if it were the committed snapshot.
- Session generation, client identity and branch are checked after asynchronous boundaries so stale work from an old session/context cannot update current UI state.
- The commit UI has a single-flight `commitBusy` guard.
- A failed or unconfirmed commit keeps local changes and tells the user to inspect History before retrying.
- The history panel fetches commits when opened. It does not itself establish that an already-open history panel is refreshed after a later commit; GitNotes currently has an explicit refresh trigger for that case.

Important distinction: MD-Editor's file-level 409 retry behavior is not automatically safer than GitNotes' expected-branch-HEAD compare-and-swap. A retry that simply adopts a new file SHA can overwrite a concurrent remote edit unless it first reconciles content and intent. Do not copy that behavior without proving equivalent conflict semantics.

### GitNotes: observed behavior

The inspected files include:
- `src/infrastructure/github/github-client.ts`
- `src/infrastructure/github/commit-working-tree.ts`
- `src/infrastructure/github/github-repository-loader.ts`
- `src/infrastructure/github/remote-repository-inspection.ts`
- `src/app/App.tsx`
- `src/modules/workspace/CommitHistoryDialog.tsx`
- related unit and browser tests.

Observed design characteristics:
- GitNotes uses a remote-first repository model: load repository metadata/tree/manifest first and fetch document blobs on demand. This is preferable to downloading all file bodies merely to display the tree.
- Git mutations use an expected branch HEAD and compare-and-swap style protection. Preserve this stronger branch-level conflict protection.
- GitHub mutation coordination exists in the repository infrastructure; inspect its exact scope and lock key before changing it. The required behavior is serialization for competing mutations of the same repository/branch without unnecessarily blocking independent branches.
- Document Save and Working Tree Commit are separate explicit operations.
- A successful Save updates the repository's known HEAD from the returned commit SHA and triggers a refresh of an already-open commit history panel.
- The shared GitHub REST fetch wrapper now uses `cache: 'no-store'` for API requests. This was added to prevent stale browser-cached branch/history reads. Keep it unless request-level evidence demonstrates a narrower safe policy.
- Remote open and save flows use sequence/version guards in several places. Audit all async paths rather than adding duplicate counters.
- Existing conflict detection must not be weakened to make sequential Save appear successful.

### Current comparative conclusions

Keep from GitNotes:
- remote-first manifest/tree loading and on-demand blob reads;
- expected-HEAD/compare-and-swap branch protection;
- explicit per-document Save and explicit batch Commit;
- mutation coordination, subject to verifying its exact lock scope;
- updating known branch HEAD from the successful commit response;
- refreshing already-open history after successful mutations;
- no-store GitHub API reads where freshness is required.

Reproduce or verify from MD-Editor:
- exact-snapshot semantics for local draft cleanup and rebase;
- preservation of edits made while an earlier local or remote save is in flight;
- strict validation of commit response SHA and per-path blob SHAs;
- stale-session/client/branch response rejection after every relevant await;
- retaining local changes after an ambiguous or failed commit;
- single-flight behavior for each mutation path, not only one UI button.

Do not copy blindly:
- MD-Editor's 409 retry that adopts a newer file SHA. First establish whether it can distinguish a harmless race from a real remote content conflict.
- MD-Editor's tree refresh strategy where GitNotes' remote-first manifest is more efficient.
- any implementation detail that conflicts with GitNotes' multi-repository, multi-branch workspace model.

## Findings requiring code-level verification

These are audit targets, not confirmed defects:

### Historical findings from the independent audit on 2026-12-15

The following findings describe the code as inspected on 2026-12-15. A-01 was subsequently fixed with per-document dirty generations and regression tests; A-05 was subsequently fixed with cross-tab mutation coordination and two-tab tests. Do not treat these historical descriptions as the current implementation status.

1. **Confirmed local flush race:** `App.tsx::flushPendingNoteSaves()` passes an unconditional `clearDirty(note.id)` callback to `useDocumentSave.flushSave()`. Unlike the debounced autosave callback, this path does not compare the saved snapshot's `updatedAt` with the current note. `flushSave()` awaits the captured operations and then calls `onSaved` without a per-document generation/version check. An edit made while the captured write is pending can therefore have its dirty markers cleared by the older flush. The current hook tests do not cover edit-during-flush. This is a confirmed code-path race; a deterministic deferred-promise regression test is required before implementation.

2. **Confirmed mutation fallback limitation:** `navigator.locks` is the cross-tab path. If unavailable, `fallbackMutationQueues` is a module-local Map and does not coordinate tabs. `waitForMutationSlot()` uses a non-atomic localStorage read/wait/write timestamp, which spaces requests but is not a mutex. The current unit test covers queued commits in one realm, not two independent tabs with Locks API unavailable.

3. **Lock-scope mismatch:** `GITHUB_MUTATION_LOCK` is one constant name, so Web Locks serialize full commit pipelines globally across repositories/branches, despite the method comment describing serialization per repository branch. The next design step must distinguish same-branch mutual exclusion from global rate-limit pacing; do not change lock scope until the multi-tab tests and rate-limit contract are explicit.

1. **Potential local-save race in `flushPendingNoteSaves()`.** The current flow appears to clear dirty note/title tracking after awaiting local persistence. Verify whether it checks that the note's content/version is unchanged since the snapshot. If it clears flags unconditionally, a newer edit made during the await could be misclassified as saved. Add a deterministic test before changing implementation.
2. **Mutation lock coverage.** Map every GitHub write operation (document Save, Working Tree Commit, rename/move/delete and any branch/ref update). Confirm all operations that can mutate the same repository/branch share the same lock key and that independent branches are not unnecessarily serialized.
3. **Snapshot correctness for batch commit.** Confirm the committed content is the exact snapshot whose local draft is cleaned/rebased, and that newer edits remain dirty.
4. **Commit response authority.** Confirm every changed path receives a verified blob SHA from the commit result or an equivalent authoritative source. Do not use a possibly stale tree read to overwrite returned commit data.
5. **Ambiguous network failure.** Confirm that a timeout after GitHub accepted a commit does not cause a blind duplicate commit. Recovery must inspect remote HEAD/history before retry.
6. **Stale async response coverage.** Audit repository switch, branch switch, tab switch, logout/session change, file reopen and overlapping refreshes.
7. **Request budget.** Measure actual request counts for tree display, opening one file, refreshing, saving one file and committing a batch. Distinguish required calls from redundant reads; do not optimize by removing concurrency/freshness checks.
8. **HTTP cache policy.** Confirm which GET endpoints require `no-store`; preserve no-store for branch refs and commit history unless a safe, tested narrower policy is established.

## Ordered implementation plan

Do these steps in order. Update status, evidence, test names and commit SHA in this document after each step.

### Step 0 — Baseline and source map
Status: `in progress`

- [x] Read MD-Editor Git/autosave/commit orchestration and GitNotes GitHub client/commit/save paths.
- [x] Record initial architectural comparison and non-transferable behaviors.
- [ ] Read the complete relevant MD-Editor tests, especially autosave, GitHub client, commit and concurrency contracts.
- [ ] Read the complete corresponding GitNotes unit and browser tests.
- [ ] Produce a source map: operation → entry point → queue/lock → remote requests → state update → tests.
- [ ] Record baseline CI status before code changes.

### Step 1 — Local draft snapshot race
Status: `pending`

- Reproduce the suspected `flushPendingNoteSaves()` race with a deterministic test: edit A starts persistence; edit B occurs before A resolves; resolving A must not clear B's dirty state or replace B's content.
- Inspect MD-Editor's exact-snapshot cleanup/rebase implementation and tests.
- Fix only the confirmed defect, preserving current local storage contracts.
- Add equivalent coverage for note body and title if they use separate dirty tracking.
- Run targeted tests, full unit tests, production build and browser tests.

### Step 2 — Git mutation serialization
Status: `complete`

- [x] Enumerate every GitHub mutation entry point. All client-side Git repository writes pass through GitHubClient.request(); the server-side OAuth token exchange is separate from repository mutations.
- [x] Verify same-repository/same-branch writes are serialized across UI entry points and tabs.
- [x] Verify different repository/branch pipeline locks are independent; retain the separate origin-wide lock only for mutative HTTP request pacing.
- [x] Verify lease release on success and operation error, expiry recovery, session closure and lease-loss detection.
- [x] Add deterministic two-tab Chromium tests with native Web Locks and with Web Locks disabled. No fixed sleep is used in the cross-tab E2E.
- [x] Preserve expected-HEAD compare-and-swap and non-force branch updates.

**Implementation and verification:** withCrossTabLock uses Web Locks when available and an atomic IndexedDB lease fallback otherwise. Commit pipeline lock keys include normalized repository path and branch; a separate origin-wide lock serializes each mutative HTTP request. The fallback lease expires after five minutes and renews every 60 seconds. Lease loss cannot cancel an already-sent HTTP request; commit branch-head revalidation and non-force update remain the final remote concurrency guards.

Commit 2e367c4a70bdf53c4e8da7278514321f2d9e8876, CI run #994 (49711549000): all five jobs passed, including 107 Chromium E2E tests, Firefox smoke, WebKit smoke, unit tests and production build.

### Step 3 — Commit snapshot and response validation
Status: `pending`

- Compare GitNotes batch commit flow line-by-line with MD-Editor's `doCommit()`.
- Verify immutable snapshot, returned commit SHA, unique per-path blob SHAs and exact-snapshot draft cleanup/rebase.
- Ensure newer local edits remain pending after an older snapshot commits.
- Add regression tests for missing/duplicate blob SHAs and edits during commit.

### Step 4 — Conflict and uncertain-result recovery
Status: `pending`

- Preserve expected-HEAD compare-and-swap.
- Test a real external branch update between inspection and ref update; GitNotes must reject it and preserve local work.
- Test timeout/connection loss after the server may have accepted the commit; inspect remote state before any retry.
- Do not silently adopt a new SHA or force-push.
- Document user-visible recovery behavior.

### Step 5 — Stale-response and session isolation
Status: `pending`

- Audit async responses across repository/branch/tab changes, logout and overlapping refreshes.
- Reuse existing sequence/session guards where sufficient.
- Add missing guards only at demonstrated gaps.
- Test that an old response cannot update the newly active workspace.

### Step 6 — Request count and cache audit
Status: `pending`

- Measure requests for initial repository load, tree display, single-file open, manual refresh, document Save and batch Commit.
- Compare with MD-Editor's equivalent flows where meaningful.
- Remove only proven redundant requests.
- Preserve no-store for freshness-critical branch/history reads unless tests prove an alternative.
- Record request budgets and why each remaining request is necessary.

### Step 7 — Final regression and documentation
Status: `pending`

- Run targeted tests, all unit tests, production build and all browser tests.
- Resolve every failure at its root cause. Do not weaken assertions to obtain green CI.
- Update this document with final behavior, tests, CI run URL/SHA and remaining limitations.
- Update `docs/ARCHITECTURE.md` and `docs/PROJECT_DOCS.md` only with verified stable architecture decisions; keep detailed execution history here.
- Do not report completion until all required checks are green.

## Working log

### 2026-12-14 — Initial comparison

- Compared the MD-Editor commit orchestration in `js/commit-history-ui.js` and its autosave/commit modules with GitNotes' GitHub client, Working Tree commit flow and application Save orchestration.
- Confirmed MD-Editor's exact-snapshot draft cleanup/rebase, response validation, session-generation checks and single-flight commit guard.
- Confirmed GitNotes' remote-first manifest/blob loading, expected-HEAD branch protection, explicit Save/Commit split and post-commit history refresh.
- Identified `flushPendingNoteSaves()` as a potential race to verify, not yet a confirmed bug.
- No implementation changes were made as part of this research entry.

### 2026-12-15 — Internal remote-link diagnostics regression closed

- Regression window: latest known-good `39e75350a5ad12e36f619d7420418e4676d6dd97`; first known-bad `1708234` (internal-link refactor).
- Root cause: internal-link opening was routed through the shared remote-open hook, but the refactor removed the application's diagnostic context and detailed failure handler. The underlying lazy blob-open path was not the cause; the observable diagnostic contract was lost.
- Restored repository/branch/source/target context, remote-tree and exact-path evidence, blob/cache/document stages, and GitHub API error details. Added progress callbacks to the shared service and unit coverage for their sequence. Kept the Chromium diagnostic assertion intact.
- Verified correction commit `717aa5c5c18e94eb61745b7e1f81ea6556642fa8`; CI run 698 / [49421242482](https://github.com/servitantgit/GitNote/actions/runs/49421242482) passed Unit tests, Browser tests (Chromium) and Production build.
- This closes the internal-link diagnostics regression. No new synchronization behavior or request-count claim is implied.


### 2026-12-15 — Independent audit confirmation

- Audited current `main` at `cfa2eee5e47fdff46cb812274fc14e549d3a784a`.
- Confirmed the local flush snapshot race by tracing `App.tsx::flushPendingNoteSaves()`, `useDocumentSave.flushSave()`, the regular autosave's `updatedAt` guard and the IndexedDB document write. No runtime fix was made during the audit.
- Confirmed that the no-Web-Locks fallback is per JavaScript realm and localStorage timestamp pacing is not atomic mutual exclusion. Existing tests do not exercise two independent tabs.
- Confirmed the mutation lock name is global rather than repository/branch scoped. This over-serializes independent branch commits when Web Locks are available.
- Added the full findings, priorities, acceptance criteria and ordered remediation stages to `docs/INDEPENDENT-TECHNICAL-AUDIT-2026-12-15.md`.
- No application source or runtime behavior was changed as part of this audit.


## Cross-tab mutation coordination follow-up

The former fallback was not a mutex: its promise Map was scoped to one JavaScript realm, while the localStorage timestamp was a non-atomic throttle. The replacement uses `withCrossTabLock`:
- Web Locks remains the preferred cross-tab exclusive lock.
- Without Web Locks, a read/write IndexedDB transaction atomically acquires a lease in `mutationLocks`; the owner renews it while active and releases it only if the stored owner still matches.
- Lease expiry recovers from a tab/process crash. If the IndexedDB lock store cannot be used, mutation fails closed rather than proceeding without coordination.
- Commit-pipeline locks are scoped to normalized repository + branch. A separate origin-wide lock serializes each mutative HTTP request around the one-second pacing timestamp and rate-limit cooldown update.
- Logout advances an origin-wide workspace-session generation before broadcasting. Dexie write hooks and every GitHub API request reject stale generations, including deferred work in tabs that have not yet processed the logout notification. The cleanup transaction is explicitly exempt so it can clear the cache while the session is fenced.

Regression coverage includes concurrent fallback callers, expired-lease recovery, the native Web Locks path, and a Chromium two-tab test with `navigator.locks` deliberately disabled.


### 2026-12-16 — Stage 6 cross-tab Git mutation serialization closed

- Completed a source inventory of GitHub write entry points. All client-side repository mutations flow through GitHubClient.request(); the server-side OAuth code/token exchange is not a repository write.
- Confirmed two scopes: repository+branch lock around the full commit pipeline, and origin-wide lock around each mutative HTTP request for shared pacing/cooldown.
- Verified Web Locks and atomic IndexedDB lease fallback, owner-checked release, five-minute expiry, 60-second renewal, fail-closed storage behavior, closed-session rejection and lease-loss reporting.
- Replaced the timing-based two-tab E2E with explicit gate synchronization and covered both native Web Locks and the no-Web-Locks fallback. Added independent-lock-key unit coverage.
- Preserved expected-HEAD revalidation and non-force branch update. Documented that an already-sent HTTP request cannot be cancelled if a fallback lease is lost.
- Commit 2e367c4a70bdf53c4e8da7278514321f2d9e8876; CI run #994 (49711549000) passed all five jobs. Chromium reported 107 passed.
- Stage 6 GitHub mutation coordination is closed. Remote-only Working Tree A-07 was subsequently completed and verified on main; see `docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md` and `docs/REMOTE-ONLY-WORKING-TREE-STAGE-7.md`. The independent synchronization research steps 3–6 (commit snapshot/response validation, uncertain-result recovery, stale-response isolation and request-count/cache audit) remain separate pending work.


### 2026-12-16 — Remote refresh and repeated-save baseline regressions

- Regression window: CI #1018 failed on `8dbdb4379bc67dcf7bc78cda04693e5f43b58388`. The corrective work is on PR #8; final CI verification is pending.
- First cause: the single-document remote refresh path updated the workspace repository's `lastKnownHead` and current document baseline from a fresh branch tree snapshot, but did not persist the complete metadata-only branch manifest. The single-document commit guard then rejected Save because the manifest HEAD lagged behind `lastKnownHead`. The missing commit-history entry was a downstream symptom.
- Fix: persist/project the fetched branch manifest before advancing `lastKnownHead`, including when the opened document itself is unchanged but other remote paths changed. Controller coverage exercises the unchanged-open-file/changed-other-path case, and Chromium checks the manifest HEAD before Save.
- Second cause: after a remote rename, conflict resolution retained the previous baseline record ID while updating its path. `commitWorkspaceDocument` then wrote a new canonical baseline ID but removed old records only when their path differed. Because the path already matched the new path, the old SHA record survived beside the new one. The next Save selected the stale duplicate and failed the manifest/baseline consistency check.
- Fix: remove all previous baseline records for the document whose ID differs from the new canonical baseline ID, matching the existing Working Tree commit and conflict-resolution behavior. Chromium now checks that only one baseline remains and that its SHA equals the manifest SHA after the first Save, then performs a second Save.
- Account-isolation coverage: a UI-level Chromium scenario edits a GitHub-backed note as account A, logs out, authenticates account B, and verifies A's note is absent from B's tree and IndexedDB after reload.
- CI #1026 (`49756050509`) on `2f3ac20eaa5eb83d2d5b70a6a6de66bb43feb4ee` passed all five jobs: 433 unit tests, 109 Chromium E2E tests, Firefox smoke, WebKit smoke and production build.
