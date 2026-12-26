# GitNotes — known issues and regression register

Audit of 2026-12-20 closed 2026-12-21 (main `98758eb`). Re-check code/tests before acting; this is a triage index, not a substitute for reproduction.

## Closed findings — do not re-investigate without new evidence

| Audit item | Status / resolution |
|---|---|
| A-01 autosave dirty-generation race | Fixed with per-document `dirtyGenerations` in `useDocumentSave.ts`; deferred-promise regression tests cover body/title edits. |
| A-02 account/workspace isolation | Product scope resolved: one active GitHub account per browser origin, identity gate, cross-tab active-account claim, session-generation fence and logout cache cleanup. Simultaneous multi-account workspaces remain explicitly out of scope. |
| A-03 HTML preview data exfiltration | Safe-mode iframe sandbox omits `allow-forms`; active content is explicit opt-in; opaque-origin boundary retained. Stage 4 CI passed. |
| A-04 document viewer failure isolation | Stage 5 completed; viewer failures are isolated at document panel level. See active plan and audit addenda. |
| A-05 GitHub mutation coordination | Stage 6 completed with repository/branch locks and atomic IndexedDB lease fallback; deterministic two-tab E2E coverage. |
| A-06 reproducible browser test harness | Stage 2 completed; current CI runs unit tests, production build, Chromium E2E, Firefox and WebKit smoke. |
| A-07 remote-only Working Tree | Stage 4 in active plan completed; remote-only rename/move/delete, sparse commit and manifest reconciliation have regression/E2E coverage. |
| A-08 local workspace product ambiguity | Superseded: 2026-12-17 retained persistent local; 2026-12-26 made GitHub primary and local secondary/explicit while signed in. Stage 5 isolation completed. |
| A-09 scroll/reflow coverage | Closed PR #29; scenario exposed and fixed a real scroll-preservation runtime defect (layout events vs user scroll, programmatic settling). |
| A-10 multi-tab workspace snapshot | Closed PR #33; shared repositories/tabs with merge + tombstones, per-window active selection. See `docs/DECISIONS.md`. |
| A-11 hidden viewers | Closed by measurement; baseline in `docs/HIDDEN-VIEWER-PROFILING.md`, lifecycle intentionally unchanged. |
| A-12 OAuth hardening | Closed PR #34; PKCE S256, D1 AES-256-GCM single-use handoff, token never in URL, local logout without grant revocation. Production login verified incognito. |

## Accepted residuals

- Concurrent handoff redemption is proven locally on SQLite, not on deployed Cloudflare D1 runtime (preview has no GitHub OAuth secrets/callback domain). Atomicity rests on the single guarded `DELETE ... RETURNING` statement.
- `ensureLocalWorkspaceMarkdownIndex` performs a full verification scan of local Markdown documents on each call (targeted repair, no full rebuild after ordinary saves). Cost on large workspaces is unmeasured; profile before optimizing.
- Hidden viewers stay mounted: linear DOM/heap cost measured in `docs/HIDDEN-VIEWER-PROFILING.md`. LRU unmount only if weak-device or many-tab evidence appears.
- No dedicated OAuth rate limiting; handle entropy, 2-minute expiry, generic errors and origin checks instead.
- Access token remains in `sessionStorage` after handoff; same-origin XSS is a residual risk.

## Flaky / race register (observed 2026-12-21, unresolved)

| Test | Symptom | Status |
|---|---|---|
| `e2e/search-workspace-isolation.spec.ts` | First attempt timed out waiting for `remote.md` after opening `owner/notes`; reproduced locally 1/6, repository dialog never appeared. | Real workspace-opening race, root cause unknown. |
| `refreshes a Markdown search entry when content changes without a timestamp change` | First attempt did not see search result within 5 s, retry passed. | Uninvestigated. |
| `e2e/github-remote-assets.spec.ts` remote-only image | Duplicate blob request for `pixel-blob` on first attempt, retry passed. | Uninvestigated. |

Do not mix fixes for these into unrelated PRs; investigate as a separate race-register task with reproduction first.

## Regression investigation record format

For each new incident record: symptom; exact known-good and first-bad SHA; first failing test/log; causal code path; confirmed root cause; minimal fix; regression tests; CI run and exact SHA; browser/device verification; status. Mark hypotheses as hypotheses, never as confirmed causes.
