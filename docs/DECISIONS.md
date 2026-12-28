# GitNotes — accepted decisions

## Product identity

- GitNotes is a multi-format browser workspace, described as "OneNote + Git"; Markdown is one format, not the product's organizing principle.
- GitNotes is separate from MD-Editor. MD-Editor is a behavioral reference; never modify its repo or deployment during GitNotes work.
- CodeMirror 6 is the Markdown source editor only. Keep the three approved modes: Source, Live (editable source + rendered preview with synchronized scrolling), Preview.

## Workspace model

- GitHub-backed workspaces are primary; the persistent local workspace is secondary but supported and independent. After sign-in/signed-in startup/reload land in the last/active GitHub repository or picker/create flow, never local merely because it was previously active. On a cold signed-out/dead-token launch the GitHub-first login gate appears and local opens only by explicit choice remembered for that browser session; while signed in local appears only by explicit switch; it is not temporary, guest-only or scheduled for removal.
- A GitHub workspace is remote-first: repository tree/metadata first, selected file bodies on demand. Browser storage is its local cache/working area; it is not a full independent clone of the remote repository.
- The local workspace is persistent local storage, separate from GitHub workspaces.
- Workspace-owned documents, trees, attachments, search indexes and Working Tree state must not leak between workspaces. Tabs remain global but preserve repository/branch identity.
- One active GitHub account per browser origin. Switching accounts requires explicit logout and cache cleanup; simultaneous multi-account workspaces are not supported.

## Save and Git operations

- Save and Working Tree Commit are different explicit actions. Per-document Save persists locally and follows the established GitHub workflow for remote documents; Working Tree Commit publishes a reviewed batch.
- No automatic commit/push while typing.
- Never silently overwrite remote conflicts or discard unsaved local changes.
- Opening/restoring a GitHub-backed tab revalidates the document against its repository branch and fetches its blob when path/SHA/mode changed.
- Remote operations remain repository/branch scoped; do not download unchanged remote blob bodies unnecessarily.

## Files and compatibility

- Notes own their attachments; no global attachment folder.
- Preserve IndexedDB database name `gitnote-local`.
- Maintain one-way MD-Editor interoperability through a separate legacy read/compatibility adapter; do not constrain native GitNotes writes to legacy conventions.
- Local workspace persistence, UI, templates, ZIP backup, tabs and workflows must not be removed as an architectural cleanup shortcut. Unchanged/opened/demo/autosaved local notes are not unsaved/unpublished during GitHub account actions; only genuinely dirty in-window local edits are named separately.
- Imported `.md` files are real Markdown notes, not binary documents. Import decoding is fatal UTF-8 exactly like GitHub-opened notes (BOM removed, line endings preserved); invalid UTF-8 is named and skipped before writes rather than lossily converted. Collision replace is explicit and compare-and-swap protected, preserves note identity/attachments/GitHub baseline, and is the only import path that may convert a legacy binary `.md` record or materialize remote-only Markdown onto its baseline. Markdown aliases (`.markdown`, `.mdown`, `.mkd`) are not silently added to the import allowlist by this decision.


## Working Tree commit messages

- The default commit message must describe the actual staged file operations rather than report only a file count. Group additions, modifications and deletions by folder; identify moves by source and destination path.
- The generated message is an editable suggestion. The user remains in control of the final commit message and explicit commit action.


## Application workflow ownership

- Keep `App.tsx` focused on React state, UI composition and presentation adapters. Document opening (binary documents, VFS nodes and internal workspace links, including lazy branch-scoped GitHub loading and stale-operation guards) belongs in `document-open-workflow-controller.ts`; note deletion and its cleanup/tab/replacement lifecycle belongs in `note-document-operations-controller.ts`. `useApplicationController` wires these workflows to current application services. Preserve focused controller regression tests for local/remote opens, internal-link failures, session-exit guards, deletion and storage errors.

## Multi-browser-tab workspace semantics (A-10, 2026-12-21)

- Shared state: repositories and open document tabs. Open documents are visible in every browser tab/window of the same origin.
- Per-browser-tab state: `activeRepositoryId` and `activeTabId`. Switching document or repository in one window must not switch it in another.
- Closing a tab or removing a repository records a tombstone so a stale snapshot from another window cannot resurrect it. Reopening after the tombstone survives.
- Synchronization is a merge of the shared state inside one IndexedDB transaction, never last-write-wins replacement of the full snapshot. BroadcastChannel propagates merged state to other windows; merge-on-save is the correctness mechanism when it is unavailable.


## OAuth handoff (A-12, 2026-12-21)

- GitHub OAuth App with `repo` scope and PKCE S256; verifier/state/browser-binding secrets live only in short-lived `__Host-` HttpOnly cookies.
- The access token never appears in a redirect URL. Callback encrypts it (AES-256-GCM, key from `OAUTH_HANDOFF_ENCRYPTION_KEY` secret, AAD binds handle hash/version/expiry) into the environment's D1 database (`OAUTH_HANDOFF_DB`, separate production/preview databases) under a hashed opaque handle with a 2-minute expiry, then redirects with the handle in the fragment.
- Redemption is `POST /auth/handoff` with strict Origin check and the browser-binding cookie; one guarded `DELETE ... RETURNING` atomically consumes the record before decryption. Post-consume failures fail closed; the record is never restored or reissued. D1/key failures fail closed with no token-in-URL fallback.
- No dedicated rate limiting is implemented; brute-force resistance is handle entropy, short expiry, generic errors and origin checks.
- Logout remains local and does not revoke the GitHub OAuth grant. Token remains in `sessionStorage` after handoff; same-origin XSS is a residual risk.
