# Stage 7 — Remote-only Working Tree contract

**Audit finding:** A-07  
**Status:** baseline complete; implementation in progress
**Approved link policy (2026-12-16):** Option A. On an explicit Markdown rename/move, GitNote must rewrite the moved file's own relative links and scan repository Markdown files to rewrite inbound links, matching MD-Editor. This scan is not part of repository open/refresh. The UI must disclose that unopened Markdown files may be fetched and show progress/results; failures must be reported and must not be presented as full success.  
**Baseline HEAD:** fc6a16d06a8f2fd3be5f0e371b7a5fadac8a2cf1  
**Scope:** complete remote-only Working Tree lifecycle without downloading unchanged repository blobs or creating fake local documents.

## 1. Objective

Make remote manifest entries first-class participants in the local Working Tree while keeping remote metadata separate from locally materialized document content.

A remote-only file must be renameable, movable and deletable without creating an empty note/binary record and without downloading its blob body. A commit must contain only explicit changes; all untouched remote files must remain present through GitHub base-tree semantics.

## 2. Confirmed current architecture

- RemoteRepositoryManifest contains the remote branch head and metadata for every repository file: path, blob SHA, mode, size and kind.
- remote-manifest-store projects remote-only VFS nodes without documentId.
- RemoteFileBaseline is associated with a materialized document through documentId.
- buildWorkingTree matches baseline entries to local notes/binaries by document identity.
- readWorkingTree reads remoteFiles, notes and binaryDocuments only; remote manifest entries and remote-only path operations are not included.
- LocalWorkspaceFileSystem.relocate changes VFS paths and materialized document paths, but does not preserve the original manifest path for remote-only nodes.
- LocalWorkspaceFileSystem.remove removes VFS nodes and local documents, but does not record a tombstone for a remote-only manifest entry.
- persistRemoteManifestWorkspace can therefore project an old manifest path again after a remote-only move/delete.
- WorkspaceFileTree hides rename/move/delete actions for remote-only files and folders containing remote-only descendants.
- buildWorkingTreeCommitPlan supports delete and reuse tree operations, but every non-deleted change currently requires a local document.
- commitWorkingTree updates materialized RemoteFileBaseline rows but does not reconcile the remote repository manifest after a commit.

## 3. Confirmed Git commit capability

GitHubClient.commitChanges already creates a Git tree over the current branch tree (base_tree). This preserves every unchanged remote file without downloading its blob body.

The existing tree operation contract supports:
- remote-only delete: delete the original path using a null SHA;
- remote-only rename/move: reuse the original blob SHA and mode at the destination, then delete the source path;
- local add/modify: write a new blob from the materialized document;
- mixed commit: combine these operations in one tree/commit/ref update.

Therefore Stage 7 must not implement a repository-wide clone or download unchanged blobs.

## 4. Target data contract

### 4.1 Keep two kinds of baseline separate

1. Remote manifest baseline is the canonical metadata snapshot for all files on the selected repository branch. It does not require documentId.
2. RemoteFileBaseline remains the baseline for materialized notes/binaries and retains documentId.

A clean remote-only file has a manifest entry and a VFS node, but no document record and no Working Tree change.

### 4.2 Proposed remote path operation overlay

Preferred candidate: add a branch-scoped Dexie table, tentatively named remotePathOperations, with records equivalent to:

- id: stable key derived from repositoryId + sourcePath;
- repositoryId: the existing branch-scoped workspace identity;
- sourcePath: immutable path in the captured remote manifest;
- currentPath: destination path, or null when deleted;
- sha, mode, size, kind: immutable source manifest metadata;
- updatedAt: local operation timestamp.

There is one record per remote manifest file with a pending path operation. There is no record for an unchanged file. No documentId is added to remote-only entries.

This is a candidate contract and must be validated against existing schema, import/materialization and refresh paths before implementation. If an equally safe representation already exists, prefer extending it over duplicating state.

### 4.3 Operation composition

- Rename/move changes currentPath while sourcePath remains stable.
- Moving a file more than once updates currentPath; it does not create chained source paths.
- Moving it back to sourcePath removes the overlay record.
- Delete sets currentPath to null. It does not erase the manifest baseline.
- Deleting a previously moved file changes its existing record to a tombstone.
- Folder move/rename maps every remote-only manifest entry under the source prefix in one transaction.
- Folder delete creates a tombstone for every remote-only manifest entry below that folder.
- Destination collisions and file/folder prefix collisions are rejected before state changes.
- A new local file at a path reserved by a pending remote tombstone must have an explicit replacement rule; until that rule is tested, reject the ambiguous collision rather than silently replacing remote content.

### 4.4 Materialization after a remote-only move

If the user opens a moved remote-only file before committing:
- resolve the blob by the immutable sourcePath/SHA from the overlay;
- materialize the content at currentPath;
- transfer the source manifest baseline into RemoteFileBaseline using sourcePath and the new documentId;
- remove the remote-only overlay record in the same transaction;
- let the existing document-identity Working Tree represent the rename.

This prevents a moved file from becoming unopenable or losing its original baseline identity.

## 5. Working Tree and conflict behavior

- readWorkingTree must merge materialized-document changes with remote path operations.
- Remote-only rename produces one rename change with sourcePath as previousPath, destination as path, and the original SHA/mode. documentId remains absent.
- Remote-only delete produces a delete change with sourcePath and original SHA/mode. documentId remains absent.
- Clean manifest entries produce no change.
- Local additions continue to use materialized document identity and write content.
- Remote inspection must compare pending source paths with the current remote tree. A remote modification/deletion of a source path touched by the overlay is a conflict, not an automatic overwrite.
- All overlay records are scoped to the existing repositoryId/branch workspace. Operations from another branch must never be merged.

## 6. Sparse commit and manifest reconciliation

Build a commit plan from existing materialized-document changes, remotePathOperations and the immutable remote manifest.

Required mapping:
- remote-only delete: delete sourcePath;
- remote-only rename/move: reuse source SHA/mode at currentPath and delete sourcePath;
- local add/modify: write blob content from the local document;
- materialized rename: retain existing document baseline behavior;
- mixed operations: one commitChanges batch.

After GitHub confirms the branch ref update:
1. apply the committed operations to the prior manifest metadata;
2. use returned commit file SHAs for written blobs and preserved SHA/mode/size/kind for reused blobs;
3. set manifest headSha to the confirmed commit SHA;
4. update materialized RemoteFileBaseline rows;
5. clear only the overlay records included in that confirmed commit.

Before commit, require the manifest head to match the expected branch head. If it is stale, stop and inspect/refresh; do not build a commit from an unverified baseline. On failure or ambiguous response, retain local operations and do not blindly retry.

Single-document Save must also reconcile the manifest if the materialized document originated from a remote-only moved file.

## 7. UI contract

- Remote-only files and folders with remote-only descendants gain rename/move/delete actions only after overlay and transaction semantics are implemented.
- Working Tree must display remote-only delete/rename changes without inventing a document title or documentId.
- A rename must show both source and destination paths.
- The file tree status map must support the relevant operation states, not only M/A.
- The user must be able to cancel/discard a pending path operation without changing GitHub.
- Commit remains explicit; no automatic commit/push is introduced.

## 8. MD-Editor compatibility: link rewriting decision

The MD-Editor reference implementation in js/file-mover.js does more than reuse a blob:
- it reads the moved Markdown file and recalculates its own relative links;
- it scans every other Markdown file in the repository and rewrites inbound references.

GitNotes currently rewrites links in materialized notes during local relocation, but cannot rewrite references inside remote-only Markdown files without fetching their bodies. A metadata-only rename/move can preserve the original blob byte-for-byte, but it cannot guarantee MD-Editor-equivalent inbound-link rewriting.

This is a product decision and a Stage 7 gate:

**Option A — explicit repository-wide link rewrite:** preserve MD-Editor behavior when the user explicitly chooses “move and update links”. Fetch Markdown bodies only for that explicit operation, rewrite only files that actually contain affected links, and show a count/confirmation before starting. Initial repository open and ordinary remote-only operations remain metadata-only.

**Option B — strict remote-first path operation:** do not fetch unopened Markdown bodies. Rewrite only already-materialized notes and warn that links in unopened notes may require manual correction. This is cheaper but is a documented behavior difference from MD-Editor.

**Decision:** Option A is approved. Implement an explicit link-rewrite workflow for Markdown rename/move. Keep ordinary remote-only operations and repository open metadata-only. Do not silently downgrade to Option B when the scan fails.

## 9. Test sequence

1. Pure domain tests for clean manifest entries, remote-only rename/delete, repeated moves, move-back cancellation, folder prefix mapping, collision rejection and conflict marking.
2. Dexie v13→v14 additive migration: add the branch-scoped remotePathOperations table without changing existing rows or table definitions; existing notes, binaries, fileNodes, remoteFiles and remoteManifests must remain intact.
3. Storage tests proving rename/move/delete operations are atomic with VFS changes and do not create note/binary records.
4. Projection tests proving moved/deleted source paths are not resurrected by persistRemoteManifestWorkspace.
5. Materialization test proving a moved remote-only file downloads by source SHA and creates a document with the destination path and original source baseline.
6. Commit-plan tests proving remote-only move uses reuse + delete, remote-only delete uses delete only, and untouched manifest entries generate no operations.
7. Commit integration tests proving manifest head/files and overlays update only after confirmed branch update; failed/ambiguous commits retain local operations.
8. Conflict and branch-isolation tests for source-path modification/deletion on another remote head and for two branches of the same repository.
9. Large-manifest fixture (at least 10,000 metadata entries) with a small number of local path operations; assert no unchanged blob fetch and no fake documents.
10. Chromium E2E for context actions, Working Tree preview and commit request payloads. Assert that untouched remote-only files cause no blob GETs.

## 10. Acceptance criteria

- Remote-only files can be moved/renamed/deleted without materializing content or creating placeholder documents.
- A moved/deleted source path does not reappear after manifest projection or reload.
- Working Tree accurately represents remote-only operations and conflicts.
- Sparse commits reuse blob SHAs and preserve all unchanged files.
- Manifest and materialized baselines reconcile to the confirmed commit head.
- A failed commit leaves the local overlay intact.
- No branch/account cross-contamination.
- No full repository blob download.
- All new behavior has unit and browser coverage; all CI jobs are green before Stage 7 closes.

## 11. Non-goals

- Do not implement the separate metadata-first remote refresh redesign in this stage beyond conflict checks required for pending overlays.
- Do not redesign GitHub auth, account/session ownership or multi-tab workspace snapshot persistence here.
- Do not change editor, search or document viewer architecture.
- Do not introduce local-first storage semantics.


## 12. Approved behavior details

- Any explicit rename/move that changes workspace paths may affect inbound Markdown links, even when the moved target is an image, PDF or other non-Markdown file. If unopened Markdown candidates exist, ask before scanning them. Repository open and refresh remain metadata-only.
- Fetch the moved Markdown blob by its original SHA, rewrite its own relative links from the old directory to the destination directory, and include the updated content in the same commit as the path move.
- Enumerate unopened Markdown candidates from the branch manifest/tree metadata, excluding files already materialized locally (their links are rewritten by the existing local relocation path). Fetch only those Markdown blob bodies with bounded concurrency; do not fetch non-Markdown blobs.
- Reuse the MD-Editor reference-rewriter semantics for Markdown links and wiki links, including skipping fenced code blocks and preserving link syntax.
- Write only files whose contents actually change. Unchanged Markdown blobs are not rewritten.
- Present an explicit pre-operation disclosure with the number of unopened Markdown files that may be fetched. Show scan progress and a final summary with the number checked and rewritten. A scan failure aborts the relocation; an apply failure is surfaced as incomplete rather than success.
- Do not claim complete link maintenance if any candidate could not be read or any required write could not be committed. Keep pending local operations recoverable; never partially push a sequence of per-file commits.
- The path operation and all rewritten file contents must be committed atomically in one Git tree/commit/ref update. If scanning fails, abort before relocation. Changed remote-only Markdown files are materialized as dirty notes in one IndexedDB transaction with their original source baselines; unchanged candidates remain remote-only.
- Rename/move of non-Markdown files does not trigger a repository-wide scan unless Markdown references are known to be relevant; inbound references to any moved path still require the scan if the policy is to preserve MD-Editor behavior. (Implementation should determine this from candidate text rather than assume extension of moved file.)


## 13. Stage 7 implementation log

### Step 1 — remote path operation persistence contract

- Added the additive Dexie v14 `remotePathOperations` table.
- Records are branch-scoped through the existing `repositoryId`; source metadata is immutable and the destination is nullable for tombstones.
- The migration does not rewrite or move existing workspace rows.
- Added domain-level operation constructors/composition helpers and unit tests.

### Step 2 — remote-only VFS lifecycle and Working Tree projection

- Remote-only file and folder move/delete operations are stored as overlay records in the same IndexedDB transaction as VFS path changes.
- Repeated moves compose over the immutable source path; moving back cancels the overlay; delete creates a tombstone.
- Manifest projection applies the overlay and no longer resurrects moved/deleted source paths.
- Working Tree reads remote path operations without creating placeholder documents.
- Sparse commit planning reuses the original blob SHA for a remote-only move and emits a delete for its source; tombstones emit only a delete.
- Commit integration tests verify branch-manifest reconciliation after the confirmed ref update, plus stale manifest/source rejection.

### Step 3 — moved remote-only file materialization

- Opening a moved remote-only file resolves the blob using the immutable source path/SHA from the overlay.
- The body is downloaded once, cached at the destination path, and its baseline remains associated with the original source path.
- The overlay is consumed in the same storage transaction, allowing normal document-identity Working Tree logic to represent the rename.
- Commit: `8a55459034f957343c0b371fb9547210478616d8`; CI #1007 passed all five jobs.

### Step 4 — repository-wide Markdown link scan service

- Added a bounded-concurrency scanner over manifest Markdown entries. It fetches only unopened Markdown blob bodies by immutable SHA.
- It rewrites links in the moved document itself and inbound links in other unopened notes, using the existing Lezer-based Markdown rewriter.
- It returns only changed file bodies; it does not mutate storage during scanning.
- The first test fixture incorrectly expected a relative link to change when both its source and target moved together. The fixture was corrected to move only the target.
- Commits: `28abc078447eebf445c88f37db7f22658c44ed31`, `2ae296b39dd92305759420fac4a69d30be4ed6f6`; CI #1009 passed all five jobs.

### Step 5 — atomic materialization of rewritten notes

- Added one IndexedDB transaction to materialize all changed remote-only Markdown files as dirty notes.
- Original SHA/mode/path remain the remote baseline; moved files retain their destination VFS path and consume their matching path overlay.
- Unchanged scanned files remain remote-only and no fake local documents are created.
- Commit: `fb0e0e993e89728e6192bdb164375b90cdea9cb2`; CI #1010 passed all five jobs.

### Step 6 — explicit confirmation, progress and result UI

- Rename/move now obtains the count of unopened Markdown candidates before fetching any bodies.
- The user must confirm the repository-wide scan. Declining leaves the path unchanged.
- During scanning, a non-dismissible progress dialog shows completed/total and the current path. A neutral result notice reports how many files were checked and rewritten.
- Scan failure aborts before relocation. If applying the prepared rewrites fails after the path change, the UI reports the incomplete operation rather than claiming success.
- The flow scans for inbound links when any workspace path moves, including non-Markdown targets, because Markdown references can point to images and other files.
- Commits: `2a130ac77b73d470031fc1a20e666c12a617cb72`, `2c52792a3868964fd4205a1e6d8937ca79c3a01c`, `edca5643c4f06ac5144ded15e71369d7da8a87ab`.
- CI #1013 passed all five jobs. CI #1012 exposed a duplicate import and test mock typing error; the Firefox/WebKit smoke failures were the same Vite parse error, confirmed in the logs, not independent browser regressions.

### Stage 7 completion record — 2026-12-17

**Status: Complete.** The Stage 7 contract and acceptance criteria are implemented and verified. The historical baseline and step-by-step implementation log above are retained; the former remaining-work list is superseded by this completion record.

- Remote-only context actions and drag/drop are available for files and folders with remote-only descendants.
- Working Tree and commit planning support remote-only move/delete without requiring local document bodies; moves reuse the original blob SHA and deletes use tombstones.
- Branch manifest reconciliation is covered after Working Tree Commit and after single-document Save of a materialized moved file.
- Unit/integration coverage includes stale manifest and source SHA rejection, folder descendants, repeated operations, branch isolation, conflicts/collisions, materialization, and 10,000-entry metadata projection.
- E2E coverage includes rename/move/delete, explicit inbound-link rewrite confirmation/progress/failure, atomic commit, refresh persistence, no unchanged blob-body fetch, and drag/drop of a 10,000-descendant folder.

**Merged PRs and exact CI evidence (all five required jobs succeeded):**

| PR | Scope | Merge SHA | PR CI | Main push CI |
|---|---|---|---|---|
| #20 | Remote-only UI and E2E coverage | `2df10753b327ab224cdbd36df21d2add341d2e5a` | Passed | #1077, `50103643461`, passed |
| #21 | Remote-open edit race regression | `1a1af7a4fb1d3d4ff3a0ca21f462a894130f9d66` | #1081, `50104685222`, passed | #1082, `50110106004`, passed |
| #22 | Large-folder drag/drop E2E | `c9ffc7093f568541e9b5e4e3e8553e11dbfd84b4` | #1083, `50110386341`, passed | #1084, `50112164610`, passed |

Final verification: main CI run #1084 passed Unit tests, Production build, Chromium browser tests, Firefox smoke and WebKit smoke on exact final main SHA `c9ffc7093f568541e9b5e4e3e8553e11dbfd84b4`.

No unchanged remote-only blob bodies are downloaded for path-only operations. The approved explicit Markdown link-rewrite workflow remains the only operation that fetches candidate Markdown bodies, and its changes are committed atomically.
