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

- Only an explicit Markdown rename/move invokes repository-wide link rewriting.
- Fetch the moved Markdown blob by its original SHA, rewrite its own relative links from the old directory to the destination directory, and include the updated content in the same commit as the path move.
- Enumerate Markdown candidates from the branch manifest/tree metadata. Fetch candidate blob bodies one at a time (or with bounded concurrency); do not fetch non-Markdown blobs.
- Reuse the MD-Editor reference-rewriter semantics for Markdown links and wiki links, including skipping fenced code blocks and preserving link syntax.
- Write only files whose contents actually change. Unchanged Markdown blobs are not rewritten.
- Present an explicit pre-operation disclosure that repository Markdown files may be fetched. Show scan/update progress and a final summary including updated files and failures.
- Do not claim complete link maintenance if any candidate could not be read or any required write could not be committed. Keep pending local operations recoverable; never partially push a sequence of per-file commits.
- The path operation and all rewritten file contents must be committed atomically in one Git tree/commit/ref update. If scanning fails, abort before commit and retain the user's local pending operation.
- Rename/move of non-Markdown files does not trigger a repository-wide scan unless Markdown references are known to be relevant; inbound references to any moved path still require the scan if the policy is to preserve MD-Editor behavior. (Implementation should determine this from candidate text rather than assume extension of moved file.)


## 13. Stage 7 implementation log

### Step 1 — remote path operation persistence contract

- Added the additive Dexie v14 `remotePathOperations` table.
- Records are branch-scoped through the existing `repositoryId`; source metadata is immutable and the destination is nullable for tombstones.
- The migration does not rewrite or move existing workspace rows.
- Added domain-level operation constructors/composition helpers and unit tests before wiring VFS or commit behavior.
- Next: atomically maintain this overlay during remote-only VFS move/delete, then project it without resurrecting source paths.
