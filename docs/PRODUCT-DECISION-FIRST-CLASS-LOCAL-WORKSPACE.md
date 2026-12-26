# Product decision — GitHub primary, local secondary

**Priority corrected:** 2026-12-26
**Original decision date:** 2026-12-17
**Status:** Approved by the user
**Scope:** GitNotes workspace model and entry priority

## Current decision (2026-12-26)

GitHub is the primary workspace. After GitHub sign-in and on every signed-in startup/reload, GitNotes lands in the last/active connected GitHub repository; if none is connected, it opens the repository picker/create flow. It never lands in local merely because local was active before sign-in, reload or a previous logout.

The local workspace remains supported and persistent, with documents, templates, ZIP backup and tabs preserved. It is secondary: while signed in it appears only after an explicit picker/tab switch; a cold signed-out/dead-token launch shows the GitHub-first login gate; local opens only after an explicit choice remembered for that browser session, so reload does not trap the user at the gate but a new cold launch returns to it. Picker/copy present GitHub first and local as an additional browser/device-only option.

Unchanged, opened/viewed, demo/seed and autosaved-to-IndexedDB local notes are saved local data, not unsaved or GitHub-unpublished work, and must not warn during GitHub logout/account actions. Only genuinely dirty in-window local edits may be named as unsaved, separately from GitHub-unpublished changes and saved browser data deleted by clear-all.

## Original decision (equal priority superseded)

The local workspace and GitHub-backed workspaces are independent working spaces.

The local workspace is not a temporary guest mode, migration surface, or legacy feature scheduled for removal. Users may choose to work in the persistent local workspace or in a GitHub repository workspace.

## Required product behavior

1. Keep the local-workspace entry point and its persistent local data model.
2. Keep local workspace data separate from every GitHub repository/branch workspace.
3. Switching between workspace types must not mix documents, tabs, file trees, attachments, search data, or Working Tree state.
4. Preserve local workspace functionality and data; lower entry priority is not removal or architectural cleanup.
5. GitHub workspaces continue to use local browser storage as their cache/working area for the corresponding remote workspace.
6. GitHub logout preserves local data and names only GitHub-unpublished changes plus genuinely unsaved in-window edits; unchanged/autosaved local notes do not warn. Clear-all is separate and names saved browser data honestly.
7. Do not infer that the two workspace types must use identical internal storage implementations. They must provide coherent, independently usable user workflows.

## Superseded documentation

This decision supersedes the unresolved proposal in `docs/ROADMAP.md`, section R-03, that asked whether the local-workspace entry should be removed or reduced to a temporary/import-only mode.

It also supersedes Stage 5 wording that described the local workspace as a legacy mode to migrate away from. Stage 5 is now a parity, isolation, and evidence-based quality audit, not a removal/migration project.

Historical notes describing the earlier cloud-only target are retained as history. They must not be interpreted as overriding this explicit decision.

## Implementation constraints

- No code behavior is changed by this decision alone.
- Do not remove local workspace routes, UI, persistence, or local-only workflows.
- Before proposing changes, audit actual behavior and identify a concrete user-facing defect or parity gap.
- Any behavior change requires focused regression tests and must preserve local user data.
