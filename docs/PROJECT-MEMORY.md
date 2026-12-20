# GitNotes — project memory

**Last checked:** 2026-12-20  
**Repository:** `servitantgit/GitNote` (exact spelling: singular `GitNote`)  
**Primary branch:** `main`  
**Production site:** https://gitnotes.pages.dev/  
**Current main SHA at last check:** `f53fbbd0e3ce72d9cbe5d9e6ff0a3cc89dcc5949`  
**Latest CI for that exact SHA:** run ID `50157416669`, all six checks successful: Unit tests, Production build, Browser tests (Chromium), Browser smoke (Firefox), Browser smoke (WebKit), Cloudflare Pages.  
**Current plan state:** stages 3–5 in `docs/ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md` are complete. No later implementation stage is approved in that plan; do not invent the next task.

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
- [Independent technical audit](INDEPENDENT-TECHNICAL-AUDIT-2026-12-15.md)
- [Approved first-class local workspace decision](PRODUCT-DECISION-FIRST-CLASS-LOCAL-WORKSPACE.md)

## Product and architecture invariants

- GitNotes is a multi-format browser workspace ("OneNote + Git"), not a Markdown-first product. CodeMirror 6 is for Markdown source editing, not all formats.
- The persistent local workspace and GitHub-backed repository/branch workspaces are equally first-class and independent. Do not remove/downgrade local mode.
- GitHub workspaces are remote-first: fetch tree/metadata first, then materialize selected files on demand. Do not clone/download the full repository.
- IndexedDB for a GitHub workspace is its repository/branch cache and working area; the separate local workspace is persistent user storage.
- Tabs are global but retain repository/branch identity. Selecting an inactive tab must not silently activate remote Git operations.
- Save and Working Tree Commit are distinct explicit operations. No automatic commits/pushes while typing. Never silently overwrite conflicts or discard unsaved work.
- Notes own their attachments. Keep workspace-owned documents, file trees, attachments, search indexes and Working Tree state isolated.
- Keep exactly three Markdown editor modes: Source, Live (editable source + preview with synchronized scrolling), Preview.
- Keep the existing IndexedDB database name `gitnote-local` for compatibility.
- One active GitHub account per browser origin is the approved scope. Switching accounts requires explicit logout and cache cleanup; simultaneous multi-account workspaces are out of scope.

## Current verified state and limits

- Main SHA `f53fbbd0e3ce72d9cbe5d9e6ff0a3cc89dcc5949` has successful CI run `50157416669` and successful Cloudflare Pages check.
- Stage 4 remote-only Working Tree and Stage 5 local/GitHub workspace parity are documented complete. Stage 5 PR #25 merged at `e42abaa3a2d49fbe5cc796a14c83a0b96482fc51`; the later documentation-only main commit is `f53fbbd`.
- The last independent audit contains older status text. Prefer newer completion evidence in the active plan and addenda; do not repeat already closed investigations.
- Working Tree commit dialog now generates an editable Ukrainian message from staged operations (grouped by folder; moves show source and destination). Verify the exact implementation SHA and CI before treating it as complete.
