# GitNotes — accepted decisions

## Product identity

- GitNotes is a multi-format browser workspace, described as "OneNote + Git"; Markdown is one format, not the product's organizing principle.
- GitNotes is separate from MD-Editor. MD-Editor is a behavioral reference; never modify its repo or deployment during GitNotes work.
- CodeMirror 6 is the Markdown source editor only. Keep the three approved modes: Source, Live (editable source + rendered preview with synchronized scrolling), Preview.

## Workspace model

- Persistent local workspace and GitHub-backed repository/branch workspaces are equally first-class and independent. The local workspace is not temporary, guest-only or scheduled for removal.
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
- Local workspace persistence, UI and workflows must not be removed as an architectural cleanup shortcut.

## Startup demonstration tab

- A fresh workspace opens a dedicated local tab named `Демонстраційна вкладка`; its body explains that it is a demo and can safely be closed without deleting other documents.
- The existing local root document `Моя перша нотатка` is renamed in place to `Демонстраційна вкладка` and its body is replaced with the approved demo text. Keep the same document ID and path, and update any restored tab label. Identify this one legacy onboarding document by its local-workspace identity and root-level path, not by comparing its body; replacing the old welcome text is intentional.
