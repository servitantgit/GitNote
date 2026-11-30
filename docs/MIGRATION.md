# GitNotes data migration notes

GitNotes is a separate application. The MD-Editor repository and deployment are reference-only and must remain unchanged.

## Local database compatibility

- Keep the IndexedDB database name `gitnote-local`.
- Dexie schema upgrades are additive. Existing notes, binary Blobs, VFS nodes, search index records, settings and note-owned attachments must not be deleted to simplify a migration.
- Schema versions 1–10 established drafts, notes, workspace snapshots, VFS nodes, binary documents, search index, settings, note attachments and the immutable GitHub `remoteFiles` baseline.
- Schema version 11 introduces branch-isolated GitHub workspace identities. It does not add or remove object stores or indexes; it migrates the repository key used by existing imported records.

## Version 11: branch-isolated workspace identity

Before version 11, imported GitHub data was stored under the repository's canonical `owner/name` ID. The workspace snapshot already retained the selected branch, but two branches could not safely coexist because notes, binary documents, VFS nodes and remote baselines shared that repository key.

Version 11 uses `githubBranchWorkspaceId(owner, repository, branch)` to derive a deterministic local identity in the form `github:<owner>/<repository>#<encoded-branch>`. The canonical GitHub owner/repository remains on `WorkspaceRepository.owner/name`; the workspace ID is a local storage key only.

When a saved workspace contains a registered GitHub repository, the migration:

1. Resolves the branch that was already selected (`selectedBranch`, falling back to `defaultBranch`, then `main`).
2. Changes the registered workspace repository ID to the branch-specific identity and updates the active repository ID and every open tab's repository ID.
3. Re-keys matching records in `drafts`, `notes`, `binaryDocuments`, `fileNodes` and `remoteFiles` to that branch identity.
4. Re-keys each `remoteFiles` primary key to `<branch-workspace-id>:<path>` so later baseline updates and deletes address the migrated records.
5. Preserves document IDs, note content, Blob bytes, paths, base SHAs, Git file modes, sync states, timestamps and tab IDs.

The local-only workspace (`local-workspace`) is unchanged. Note attachments remain keyed by their globally unique parent note ID and are not rewritten. Search-index records also retain their document IDs and need no migration. Records whose repository is not registered in the saved workspace are left untouched rather than being assigned to a guessed branch.

Connecting another branch now creates or activates a separate workspace identity. Import is idempotent for that branch and refuses to replace existing local data. Switching branches does not merge workspaces, refresh remote files, create commits or push changes. Existing tabs remain globally open and keep their originating branch context.

## Verification requirements

- Browser migration coverage must seed a real Dexie-compatible version 10 IndexedDB schema and verify the version 11 upgrade.
- Verify that notes, binary records, VFS nodes, drafts, remote baseline records and workspace/tab references all use the same new branch identity.
- Verify that content, Blob size, paths, base SHAs, sync states and existing active tab survive the migration.
- Keep unit coverage for deterministic branch identity, including branch names containing `/`.
- The migration is complete only when Unit tests, Chromium browser tests and Production build pass for the exact latest `main` commit.

## MD-Editor reference boundary

MD-Editor may be inspected for proven editor, attachment and UI patterns, but its source, tests, repository settings and deployment are not part of GitNotes migrations and must not be modified.
