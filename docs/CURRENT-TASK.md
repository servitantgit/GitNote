# Current task — GitNotes

Last checked: 2026-12-21 CET
Repository: servitantgit/GitNote
Branch: main
Verified implementation SHA: dd86d322fb57ae8cb851fdf5568745595d8b5b89 (later commits are documentation-only)

## Completed task

Implement and merge the IndexedDB-backed Markdown link dependency index so local and GitHub rename/move operations read only indexed dependents, while preserving existing link-rewrite semantics and the remote-first workflow.

Merged as PR #28: `dd86d322fb57ae8cb851fdf5568745595d8b5b89`.

- Added `workspace-link-index` with Lezer-based extraction, forward records, reverse dependencies and repository/branch version records.
- Added IndexedDB schema v16 and maintained the index across create/edit/save, import, lazy materialization, GitHub refresh, delete, relocation and conflict resolution.
- Added one-time local backfill and confirmed, bounded-concurrency remote backfill; later GitHub moves reuse the index and fetch only dependent blobs.
- Re-keyed remote-only Markdown documents without reading link-free content; moved Markdown documents with links are re-indexed after relocation.
- Removed the post-move full note reload; only changed note paths are refreshed.
- Added unit, storage, controller and browser regression coverage and documented the design in `docs/WORKSPACE-MARKDOWN-LINK-INDEX.md`.

## Previous completed task: independent architecture/reliability audit

The 2026-12-20 audit remains the source for follow-up priorities A-09 through A-12; no audit finding was silently closed by the link-index implementation.

## Audit scope and result

- Verified the targeted App workflow extraction plan: binary document opening, file-node/internal-link opening, note deletion, focused tests and documentation are complete on main.
- Confirmed that this plan is a targeted workflow extraction, not a blanket App.tsx line-count target or a declaration that all application orchestration has been removed.
- Reviewed application composition/controllers, workspace persistence, document viewer lifecycle, scroll coverage, GitHub mutation coordination and current OAuth handlers.
- Identified open follow-ups A-09 (scroll/reflow E2E), A-10 (multi-browser-tab workspace snapshot semantics), A-11 (hidden viewer profiling/App orchestration) and A-12 (OAuth security review).
- Corrected contradictory/stale architecture, remote-only Working Tree, sync research, project memory and handoff documentation.
- No new runtime defect was confirmed in this static audit. No runtime code or product behavior was changed.

## Verification

Main SHA `dd86d322fb57ae8cb851fdf5568745595d8b5b89`.
CI run `50680056923` (#1195): Unit tests, Production build, Chromium E2E, Firefox smoke, WebKit smoke and Cloudflare Pages deployment all succeeded.

## Follow-up priorities

1. ~~Semantic-anchor browser coverage (A-09)~~ — done in PR #29; the scenario exposed and fixed a real scroll-preservation runtime defect. Workspace link-index hardening followed in PR #30–#32 (atomic relocation index update, local stale detection).
2. ~~A-10 multi-browser-tab workspace semantics~~ — done in PR #33: shared repositories/tabs with merge and tombstones, per-window active repository/tab. See `docs/DECISIONS.md`.
3. ~~A-12 OAuth security hardening~~ — done in PR #34: PKCE S256, D1-backed AES-256-GCM single-use handoff, token never in redirect URL, logout stays local without grant revocation. Production login verified end-to-end in an incognito window 2026-12-21. Residual: concurrent redemption proven locally on SQLite, not on deployed D1 runtime (preview has no GitHub OAuth secrets/callback domain).
4. ~~A-11 hidden viewer profiling~~ — baseline recorded in `docs/HIDDEN-VIEWER-PROFILING.md`. Viewer lifecycle intentionally unchanged; LRU unmount remains a possible next step only if weak-device measurements or real many-tab scenarios confirm a problem.

No runtime implementation task is started by this audit. Preserve the approved local/GitHub workspace model, explicit Save versus Commit behavior, global tab identity, remote-first lazy loading, branch-scoped operations and logout cleanup contract.
