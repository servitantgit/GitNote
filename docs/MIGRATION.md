# MD-Editor reference and GitNotes implementation boundary

GitNotes is a separate application with its own repository, deployment, data model and release lifecycle. MD-Editor remains an independent reference project. Never modify its repository or deployment as part of GitNotes work.

The purpose of this document is to record which MD-Editor patterns are relevant to GitNotes and whether the corresponding GitNotes capability exists. It is not a promise to copy MD-Editor wholesale: inspect the current reference implementation, tests, dependencies, license and architectural fit before adapting any code.

| Area | Relevant reference or decision | GitNotes status |
| --- | --- | --- |
| Markdown editor | Move to CodeMirror 6; preserve per-tab editor state and synchronized Source/Live/Preview behavior. | Implemented with exactly three modes and per-tab editor state. |
| Local persistence | Keep editing independent from remote Git transport. | Implemented through `DocumentSource`, Dexie and the `gitnote-local` IndexedDB database. |
| Attachments and images | Reuse proven image insertion/compression patterns where compatible; keep ownership explicit. | Note-owned Blob attachments, toolbar/clipboard/OS drag-and-drop insertion, Live/Preview rendering and transactional cleanup are implemented. Workspace image files remain ordinary VFS binary files. |
| File tree and navigation | Use one repository-scoped hierarchy for notes and other files. | Implemented through the VFS with folder creation, rename, move, drag-and-drop and recursive deletion. |
| Search | Search local workspace content without requiring GitHub requests. | Persistent local search covers Markdown, DOCX, XLSX, PPTX, HTML and SVG. PDF text extraction/OCR is not implemented. |
| GitHub authentication | Use a separate GitHub OAuth App and keep the client secret server-side. | Cloudflare Pages OAuth handlers and the sign-in entry are implemented. Deployment still requires `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` secrets and a separately configured OAuth App. |
| GitHub repositories | Keep transport behind an infrastructure adapter and bind operations to an explicit repository and branch. | Repository/branch picker, REST/Git Data adapter, branch snapshot import and branch-isolated local workspaces are implemented. |
| Working Tree and commits | Keep local changes explicit and publish reviewed batches atomically. | Implemented: local Working Tree diff, commit preview, one explicit atomic Commit, stale-branch checks, safe refresh, explicit conflict resolution and read-only commit history. Commit publishes directly to GitHub; there is no separate Push action. |
| Office/PDF/HTML | Use format-specific viewers/editors rather than forcing files through Markdown. | DOCX/XLSX/PPTX editing, HTML source editing with sandboxed preview, and read-only native PDF viewing are implemented. |
| UI primitives | Prefer accessible, maintained dialogs, prompts, menus and other common controls. | GitNotes uses its shared accessible workspace action dialog and controlled popovers; inspect existing components before adding replacements. |

## Data and behavior boundaries

- GitNotes preserves the IndexedDB database name `gitnote-local`; schema upgrades are additive. Schema v12 adds the branch-scoped `remoteManifests` store (indexes: repository ID, branch, HEAD SHA and capture time) without rewriting or deleting existing records in `remoteFiles`, notes, drafts, attachments or workspaces. The v11→v12 migration is covered by Playwright and verifies preservation of existing note content and remote baseline records. Do not delete or recreate existing notes to simplify a change.
- Local typing, autosave, rename, move and delete operations affect IndexedDB only. They do not create commits or silently synchronize with GitHub.
- GitHub requests are made only through explicit repository, branch, history, refresh and Commit workflows. Commit is non-force and refuses stale/conflicting branch updates.
- Tabs are global and retain repository/branch context. Switching the active repository does not silently change a tab's repository; inactive-repository tabs remain locally editable while remote operations are disabled.
- Attachments belong to individual notes. Do not replace this with one shared global attachment directory.
- Office engine source is vendored in `src/vendor/office-engine` under its MIT license. Do not add a runtime/npm dependency or remote download for the engine; updates are selective and manually reviewed.
- Local file-picker import is an explicit allowlist. GitHub branch snapshot import preserves every regular Git blob, treating recognized Markdown paths as notes and other files as binary Blobs. Unsupported binary files can be downloaded unchanged; cross-format conversion is not implemented.
- Symlinks and submodules are rejected. Git LFS pointer blobs are retained as ordinary Git blobs rather than dereferenced.
- OAuth uses a separate app configuration. Token refresh/revocation and PKCE are not implemented; the current access token is tab-scoped in sessionStorage.
- The current search index does not extract PDF text or perform OCR. Search-result navigation to a matched source range is currently supported for Markdown notes only.

## Working rule

Before reusing an MD-Editor capability, inspect its current implementation and tests. Adapt only the smallest relevant part, preserve GitNotes' own contracts and storage model, and keep MD-Editor untouched.
