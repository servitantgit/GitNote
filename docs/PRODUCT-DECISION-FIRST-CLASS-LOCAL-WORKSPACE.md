# Product decision — local workspace remains first-class

**Decision date:** 2026-12-17  
**Status:** Approved by the user  
**Scope:** GitNotes workspace model and Stage 5

## Decision

The local workspace and GitHub-backed workspaces remain equally first-class, independent working spaces.

The local workspace is not a temporary guest mode, migration surface, or legacy feature scheduled for removal. Users may choose to work in the persistent local workspace or in a GitHub repository workspace.

## Required product behavior

1. Keep the local-workspace entry point and its persistent local data model.
2. Keep local workspace data separate from every GitHub repository/branch workspace.
3. Switching between workspace types must not mix documents, tabs, file trees, attachments, search data, or Working Tree state.
4. Preserve local workspace functionality; do not remove or downgrade it as part of architectural cleanup.
5. GitHub workspaces continue to use local browser storage as their cache/working area for the corresponding remote workspace.
6. Logout must continue to follow its explicit unsaved-data warning and confirmation contract. This decision does not silently change the already implemented logout cleanup behavior.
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
