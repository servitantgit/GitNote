# Current task — GitNotes

Last checked: 2026-12-21 CET
Repository: servitantgit/GitNote
Branch: main
Stable implementation SHA: c9348227e3afa5ba706bff8bfd47dd9041ade7b6

## Current stable state

The latest main commit is the accepted stable checkpoint. The implementation after the earlier link-index milestone includes:

- A-09 scroll/reflow preservation and semantic-anchor browser regression coverage (PR #29), followed by link-index atomic relocation and stale-index hardening (PRs #30–#32).
- A-10 multi-browser-tab workspace semantics: shared repositories/tabs, merge and tombstones, per-window active selection (PR #33).
- A-12 OAuth hardening: PKCE S256 and D1-backed AES-256-GCM single-use handoff. Production login was verified end-to-end in an incognito window. Accepted residual: concurrent redemption was proven locally on SQLite, not on deployed D1 runtime (PR #34).
- A-11 hidden-viewer profiling recorded in `docs/HIDDEN-VIEWER-PROFILING.md`; viewer lifecycle intentionally unchanged.
- Dead GitHub token recovery: a confirmed GitHub /user 401 clears the invalid session and returns to sign-in; transient, 403 and 429 errors do not get misclassified as invalid tokens (PRs #39–#41).
- Installable PWA shell, manifest/icons, offline local-workspace shell behavior, navigation cache strategy and service-worker update handling (PR #40).
- Workspace search now matches titles and paths and can index unopened remote Markdown files by blob SHA, with bounded concurrency and a 2 MiB per-file limit; remote files are not materialized merely by search (PR #42).
- Landing page copy and product presentation updated to reflect the implemented feature set (PR #43).

## Latest verification

Main SHA: `c9348227e3afa5ba706bff8bfd47dd9041ade7b6`.
Main CI run #1245 (`50849372676`): Unit tests, Chromium browser tests, Firefox smoke, WebKit smoke and production build all succeeded.

PR #42 search change was merged and its CI run #1243 passed all five jobs. PR #43 landing-page update was merged; Cloudflare reported its Preview deployment successful. The main CI result above is the verification for the current main commit.

## Accepted residuals and follow-up register

See `docs/KNOWN-ISSUES.md` for the current race/flaky register and accepted security/performance residuals. Do not treat the older A-09 through A-12 audit list as open work: all four audit items are closed, with the residuals explicitly recorded there.

No new implementation task is active at this checkpoint. Preserve the approved local/GitHub workspace model, explicit Save versus Commit behavior, global tab identity, remote-first lazy loading, branch-scoped operations and logout cleanup contract.
