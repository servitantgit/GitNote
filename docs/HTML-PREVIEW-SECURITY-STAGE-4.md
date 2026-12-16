# Stage 4 — HTML Preview security boundary

**Status:** Complete and verified (2026-12-16).  
**Repository:** `servitantgit/GitNote`, `main`  
**Audit item:** A-03 (P1).

## Confirmed baseline

- HTML is rendered in a separate iframe with an opaque origin: `allow-same-origin` is absent.
- Safe mode is the default. Its CSP blocks untrusted scripts, network connections, external images/fonts/media, nested frames, workers and objects.
- Active content is opt-in per viewer and visibly warns that scripts and external requests may send document contents to external servers.
- The host print bridge uses a per-document nonce and validates `event.source` and the message value.
- Existing unit tests check CSP construction; the existing Chromium E2E test checks blocked scripts/fetch and active mode.
- A gap remains: the iframe sandbox currently grants `allow-forms` even in safe mode. CSP `form-action` is not enforced when delivered through a meta element, so it cannot be relied on to block form submission. The opaque origin does not itself prevent form-based exfiltration.

## Security decision

Safe mode must deny form submission at the iframe capability boundary, not rely on a meta CSP directive. Only explicit active-content opt-in may add `allow-forms`. The iframe must remain opaque-origin in both modes.

## Implementation sequence

1. [x] Preserve the existing default-deny CSP and explicit active-content control.
2. [x] Remove `allow-forms` from the safe-mode iframe sandbox; add it only in active-content mode.
3. [x] Expand browser regression coverage for fetch, XHR, external images, redirects and form submission in safe and active modes.
4. [x] Verify CSP and sandbox behavior in the complete Chromium E2E suite and run all five CI jobs.
5. [x] Reconcile architecture and audit documentation with the verified implementation and CI evidence.

## Acceptance criteria

- Safe mode is the default and blocks script execution and all tested outbound network paths.
- Safe mode does not permit form submission.
- Active mode is never enabled implicitly and permits the explicitly opted-in behavior.
- Both modes keep an opaque iframe origin; preview code cannot read the parent DOM or GitNotes storage.
- The host print bridge continues to work without granting same-origin access.
- No existing HTML source editing, save, preview update or print behavior regresses.
- All five CI jobs pass on the final implementation commit.

## Scope guardrails

- Do not grant `allow-same-origin`.
- Do not weaken the safe-mode CSP.
- Do not silently enable active content for imported or repository HTML.
- Do not change HTML editor, save, or remote file-loading behavior outside what is needed for this security boundary.


## Completion evidence

- Implementation commit: `fc75ba526e8b4f170d8d459cbd194ab396679754`.
- Regression-test correction: `74e205dae091bddbe0931a0f8cf282940f0e46a6` (the active-mode redirect assertion checks the actual initial redirect request; Chromium's CORS handling does not guarantee that the redirected cross-origin request reaches the route handler).
- CI run #985 (`49704087134`) on `74e205d`: all five jobs passed — Production build, Unit tests, Chromium E2E, Firefox smoke and WebKit smoke.
- Safe mode removes `allow-forms`; active mode grants it only after explicit user opt-in. Neither mode grants `allow-same-origin`.
- Chromium E2E covers blocked safe-mode form submission and outbound requests, active-mode script/network/form behavior, parent DOM isolation and the print bridge.

A-03 is closed for the tested sandbox boundary. This does not claim that active-content mode is safe for untrusted HTML; it remains an explicit trust decision.

Verification: commit `74e205dae091bddbe0931a0f8cf282940f0e46a6`, GitHub Actions run #985 (`49704087134`); all five jobs passed (Production build, Unit tests, Chromium E2E, Firefox smoke and WebKit smoke). The exact evidence is also tracked in [ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md](./ACTIVE-IMPLEMENTATION-PLAN-2026-12-16.md).
