# Workspace Markdown link dependency index

## Purpose

Moving or renaming one workspace path must not read every Markdown document just to discover whether any document links to it. GitNotes now maintains a reverse dependency index built from parsed Markdown link and image destinations.

The Lezer Markdown parser remains the source of truth. The index excludes code examples, external URLs and fragment-only links. It retains resolved internal paths even when the target does not currently exist, so a dangling link is already indexed if that target is created later. Path rewriting still checks the current VFS before changing content.

## Data model

IndexedDB schema version 16 adds three workspace-scoped tables:

- `workspaceLinkIndex`: one record per Markdown source document, keyed by repository, branch and path. It stores the source version and normalized internal target paths, including dangling targets.
- `workspaceLinkDependencies`: one reverse edge per source-to-target relation, keyed by repository, branch and target path and indexed by source path for replacement/deletion.
- `workspaceLinkIndexVersions`: branch-scoped readiness and source-manifest version. A missing/non-ready record triggers a backfill.

Repository and branch are part of every identity and lookup. Local workspace uses the `local` branch key. GitHub workspaces use the selected branch.

## Update lifecycle

The index is maintained when Markdown documents are created, edited/saved, removed, imported, lazily materialized, refreshed from GitHub, rewritten after a move, or changed by conflict resolution.

For existing local data, the first relocation performs a one-time backfill from the currently stored notes. For a GitHub branch, the first move requiring remote link analysis (or a changed manifest HEAD) asks for confirmation before building the index from materialized notes plus remote Markdown blobs. The backfill uses at most four concurrent blob reads and reuses those contents during the subsequent candidate scan. If the manifest HEAD is unchanged, the backfill does not fetch remote blobs again.

## Relocation algorithm

1. Build the complete VFS path-change map, including descendants of a moved folder.
2. Resolve the repository/branch index and backfill only if no ready index exists.
3. Query reverse edges for the moved target paths.
4. Add moved Markdown documents themselves, because their own relative links may need rewriting.
5. Read only those local note records by the repository/path index. For GitHub remote-only notes, translate indexed current paths to immutable manifest source paths and fetch only those candidate blobs.
6. Rewrite with the existing Lezer-based link rewriter.
7. Update changed documents and their index entries; retain existing remote path-operation and baseline semantics.
8. After relocation, refresh in-memory notes by applying path changes and read back only the changed note paths. The controller does not reload the repository's entire note collection.

A moved binary/file with no inbound links therefore produces no unrelated Markdown document reads once its index has been built. A moved Markdown document is still read because its own relative links may change.

## Local stale detection invariants

1. `sourceVersion` is a hash of the canonical indexed representation
   (`workspace-link-index/v1`, repository, branch, path, content). Sync
   metadata (`updatedAt`, `baseSha`, `syncState`) and title never affect it.
2. `generation` versions the whole local indexed set. It changes atomically
   in the same IndexedDB transaction as the document and index mutation,
   once per logical transaction, and only when the indexed representation
   actually changes. No-op saves and identical re-imports do not move it.
3. `ensureLocalWorkspaceMarkdownIndex` reads, verifies and repairs in one
   readwrite transaction, so a concurrent change cannot produce an index
   built from mixed state. It compares individual `sourceVersion` hashes —
   detecting a direct write that changed content without changing the
   record count — and repairs only divergent entries. Record count is an
   auxiliary guard, not an integrity check. A verified ready index is left
   untouched; ordinary saves never trigger a full rebuild. Note the
   distinction: verification is a full scan of local Markdown documents on
   each ensure (inside the readwrite transaction), even though repair is
   targeted and rebuild is avoided. Its cost on large workspaces should be
   measured before optimizing the mechanism.
4. No production path mutates Markdown notes bypassing the centralized
   store functions. A guard test fails CI on direct `database.notes`
   mutations outside audited call sites.

## Failure and invalidation behavior

- Index records are isolated by repository and branch.
- Source version is stored with each document/edge and refreshed with document writes.
- A missing index version triggers a full one-time rebuild rather than treating an empty index as authoritative.
- A changed GitHub manifest HEAD triggers a new branch index build so remote-only content changes are reflected.
- Rename/move index maintenance (re-keying remote-only documents, removing old paths, re-indexing rewritten notes) runs inside the same IndexedDB transaction as the VFS relocation. An interruption rolls the whole move back instead of leaving moved files with a stale index.
- The index is an optimization, not a replacement for the existing parser or path validation.

## Tests

- `workspace-link-index.test.ts`: reverse lookup, repository/branch isolation, moved Markdown documents, unlinked targets and duplicate identity rejection.
- `markdown-workspace-links.test.ts`: Lezer extraction of real links/images while excluding code and external targets.
- `scan-remote-markdown-link-rewrites.test.ts`: remote blob reads are restricted to indexed candidate paths.
- `local-workspace-file-system-remote-paths.test.ts`: an unlinked move with a ready index does not query/read unrelated note records; remote-only Markdown index records are re-keyed without fetching a link-free document.
- `workspace-tree-operations-controller.test.ts`: post-move refresh reads only changed note paths, not the whole repository.
- `database.test.ts`: schema registration for the three new tables.

Run `npm test` and `npm run build` before merging. Browser/CI verification must be recorded against the exact final commit SHA.
