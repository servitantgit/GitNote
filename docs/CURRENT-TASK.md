# Current task — GitNotes

Last checked: 2026-12-20 CET
Repository: servitantgit/GitNote
Branch: main
Verified HEAD: 2bd8bf8839deaa6c730222eaf5a34d1da36a80a5

## Completed task

Independent architecture/reliability audit of the current main and reconciliation of stale project documentation, preserving all approved product decisions.

## Audit scope and result

- Verified the targeted App workflow extraction plan: binary document opening, file-node/internal-link opening, note deletion, focused tests and documentation are complete on main.
- Confirmed that this plan is a targeted workflow extraction, not a blanket App.tsx line-count target or a declaration that all application orchestration has been removed.
- Reviewed application composition/controllers, workspace persistence, document viewer lifecycle, scroll coverage, GitHub mutation coordination and current OAuth handlers.
- Identified open follow-ups A-09 (scroll/reflow E2E), A-10 (multi-browser-tab workspace snapshot semantics), A-11 (hidden viewer profiling/App orchestration) and A-12 (OAuth security review).
- Corrected contradictory/stale architecture, remote-only Working Tree, sync research, project memory and handoff documentation.
- No new runtime defect was confirmed in this static audit. No runtime code or product behavior was changed.

## Verification

Main SHA `2bd8bf8839deaa6c730222eaf5a34d1da36a80a5`.
CI run `50670468225` (#1150): Unit tests, Production build, Chromium E2E, Firefox smoke, WebKit smoke and Cloudflare Pages deployment all succeeded.

## Follow-up priorities

1. Add semantic-anchor browser coverage for width reflow, wrapped text, image loading and Source/Live/Source transitions (A-09).
2. Define whether persisted workspace snapshots are shared or browser-tab-specific, then add a deterministic two-tab reproduction before choosing a fix (A-10).
3. Profile several large Office/PDF tabs before changing hidden-viewer lifecycle (A-11).
4. Perform a separate OAuth security review before changing scopes, token delivery, PKCE or revocation behavior (A-12).

No runtime implementation task is started by this audit. Preserve the approved local/GitHub workspace model, explicit Save versus Commit behavior, global tab identity, remote-first lazy loading, branch-scoped operations and logout cleanup contract.
