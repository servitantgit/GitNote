# GitNotes — project memory

**Last checked:** 2026-12-20  
**Repository:** `servitantgit/GitNote` (exact spelling: singular `GitNote`)  
**Primary branch:** `main`  
**Production site:** https://gitnotes.pages.dev/  
**Last verified implementation SHA:** `dd86d322fb57ae8cb851fdf5568745595d8b5b89` (PR #28 merge; later commits are documentation-only).  
**Latest CI for that exact SHA:** run `50680056923` (#1195), completed successfully; Unit tests, Production build, Chromium E2E, Firefox smoke, WebKit smoke and Cloudflare Pages deployment all succeeded. [CI run](https://github.com/servitantgit/GitNote/actions/runs/50680056923).
**Current plan state:** stages 3–5 in `docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md` are complete. The separate Markdown link dependency index improvement was implemented and merged via PR #28; it does not reopen or extend that plan.

## Mandatory preflight

1. Verify the full repository name `servitantgit/GitNote`, branch `main`, and current head before every write. Do not use the similarly named MD-Editor repository.
2. Read this file, `docs/DECISIONS.md`, and relevant entries in `docs/KNOWN-ISSUES.md`.
3. Read `docs/AGENT.md` for operating rules and only the relevant sections of `docs/PROJECT_DOCS.md`, architecture, research and stage documents. Search by heading/term; do not load the 111 KB project history wholesale for unrelated tasks.
4. Read the active plan and verify its stage status against current code, tests and CI. A completed plan is not permission to start an unapproved next stage.
5. Compare behavior with working MD-Editor where relevant. MD-Editor is a reference implementation only; do not modify its repository or deployment.
6. For regressions, identify the known-good/first-bad window, exact causal code path and reproducible failing assertion before editing. Do not stack speculative fixes or weaken tests.
7. Every behavior change needs focused tests and relevant browser/E2E coverage. Verify the exact SHA and all required CI jobs; review the diff before claiming completion.
8. Update the memory, decision register, issue register and canonical technical document when facts or decisions change.

## Canonical documentation

- [Agent rules](AGENT.md)
- [Product roadmap](ROADMAP.md)
- [Active implementation plan](ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md)
- [Architecture](ARCHITECTURE.md)
- [Project implementation reference](PROJECT_DOCS.md)
- [Remote-first workspace and Working Tree](Remote-first-workspace.md)
- [GitHub sync research](GITHUB-SYNC-RESEARCH.md)
- [Independent technical audit, historical](INDEPENDENT-TECHNICAL-AUDIT-2026-12-15.md)
- [Current independent technical audit](INDEPENDENT-TECHNICAL-AUDIT-2026-12-20.md)
- [Approved App workflow extraction plan](APP-WORKFLOW-EXTRACTION-PLAN.md)
- [GitHub-primary/local-secondary workspace decision](PRODUCT-DECISION-FIRST-CLASS-LOCAL-WORKSPACE.md)
- [Workspace Markdown link dependency index](WORKSPACE-MARKDOWN-LINK-INDEX.md)

## Product and architecture invariants

- GitNotes is a multi-format browser workspace ("OneNote + Git"), not a Markdown-first product. CodeMirror 6 is for Markdown source editing, not all formats.
- GitHub is primary after sign-in/startup/reload; persistent local is secondary/explicit while signed in; a cold signed-out/dead-token launch shows the GitHub-first login gate and local opens only by explicit choice for that browser session. Do not remove local data/templates/ZIP/tabs.
- GitHub workspaces are remote-first: fetch tree/metadata first, then materialize selected files on demand. Do not clone/download the full repository.
- IndexedDB for a GitHub workspace is its repository/branch cache and working area; the separate local workspace is persistent user storage.
- Tabs are global but retain repository/branch identity. Selecting an inactive tab must not silently activate remote Git operations.
- Save and Working Tree Commit are distinct explicit operations. No automatic commits/pushes while typing. Never silently overwrite conflicts or discard unsaved work.
- Notes own their attachments. Keep workspace-owned documents, file trees, attachments, search indexes and Working Tree state isolated.
- Keep exactly three Markdown editor modes: Source, Live (editable source + preview with synchronized scrolling), Preview.
- Keep the existing IndexedDB database name `gitnote-local` for compatibility.
- One active GitHub account per browser origin is the approved scope. Switching accounts requires explicit logout and cache cleanup; simultaneous multi-account workspaces are out of scope.

## Current verified state and limits

- Main SHA `dd86d322fb57ae8cb851fdf5568745595d8b5b89` passed CI run `50680056923` (#1195): all five required jobs plus Cloudflare Pages deployment succeeded.
- PR #28 added the branch-scoped Markdown link dependency index (IndexedDB v16), lifecycle updates, one-time backfill, local/GitHub indexed relocation, and targeted post-move refresh. The implementation and tests are documented in `docs/WORKSPACE-MARKDOWN-LINK-INDEX.md`; PR and main CI both passed.
- Remote-only Working Tree A-07 is complete; Stage 5 isolation remains, with 2026-12-26 GitHub-primary/local-secondary entry priority superseding equal priority.
- The approved targeted App workflow extraction is complete on main. The selected binary-open, file-node/internal-link and note-deletion workflows are integrated; the original branch's App.tsx was adapted rather than copied wholesale.
- The 2026-12-20 independent audit found documentation drift and remaining follow-up risks A-09 through A-12. No new runtime defect was confirmed in that static review; no runtime behavior was changed.
- The local workspace remains persistent and secondary. Save/Commit, global tab identity, repository/branch scoping, GitHub-logout preservation of local data, and no phantom unsaved warnings for unchanged/autosaved local notes must be preserved.
- The extraction branch has no remaining approved implementation that needs porting. It has not been deleted; do not delete it unless explicitly requested.


## Latest verified implementation — document workflows

- On `main`, commit `620a28dc8b9d8674374b8557226b5437e38d80b2` extracted document opening and note deletion workflows from `App.tsx` into `document-open-workflow-controller.ts` and `note-document-operations-controller.ts`, with focused unit tests. Follow-up `d1ea011ff6ccf2f17ac2e61c8cd335488cb4566f` removed unused declarations left by the extraction after TypeScript `noUnusedLocals` rejected them.
- The final code SHA `d1ea011` passed all five CI jobs, including Chromium E2E, Firefox/WebKit smoke, unit tests and production build. CI run: `50669833316`.
- The selected implementation from `refactor/finish-app-workflow-extraction` is integrated into `main`; the old branch's `App.tsx` was not copied wholesale. The documentation follow-up passed full CI on `2bd8bf8`; no remaining approved code from that branch is required. The branch remains untouched because no deletion was requested.
