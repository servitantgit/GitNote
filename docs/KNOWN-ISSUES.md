# GitNotes — known issues and regression register

Statuses below reflect the audit of main SHA `2bd8bf8839deaa6c730222eaf5a34d1da36a80a5` on 2026-12-20. Re-check code/tests before acting; this is a triage index, not a substitute for reproduction.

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
| A-08 local workspace product ambiguity | Superseded by approved 2026-12-17 decision: local and GitHub workspaces remain equally first-class; Stage 5 parity/isolation completed. |

## Open risks / follow-up

### A-09 — scroll/reflow browser coverage

- **Status:** partial coverage; no confirmed product defect in the audit.
- **Gap:** broader browser scenario for width reflow, long wrapped paragraphs, image loading and semantic-anchor restoration.
- **Rule:** do not assert brittle fractional scrollTop values after width changes; use logical line/offset or semantic anchors.

### A-10 — multi-tab persisted workspace snapshot

- **Status:** implementation risk identified; real conflicting-write scenario not reproduced.
- **Mechanism:** multiple tabs persist a whole workspace snapshot to one Dexie row without a cross-tab merge/version guard.
- **Next step:** first define whether persisted workspace state is shared or tab-specific; add deterministic two-tab reproduction before selecting merge/versioning behavior. Do not implement speculative locking.

### A-11 — App orchestration / hidden viewers

- **Status:** maintainability/performance observation, not a confirmed defect.
- **Current evidence:** `src/app/App.tsx` is 1,367 lines at main `2bd8bf8`; it still owns React/editor/runtime state, startup and dependency wiring, dialog lifecycle, note editing/creation, save/discard adapters and attachment/image callbacks. The targeted approved workflow extraction is complete, but this does not mean every use case has left App. `AppWorkspace.tsx` maps every binary tab and hides inactive panels with `display: none`, so inactive Office/PDF/HTML/Image viewers remain mounted. Per-document Error Boundaries isolate render failures but do not by themselves reduce viewer memory/CPU use.
- **Next step:** profile memory/CPU with several large Office/PDF tabs before changing viewer lifecycle or undertaking another broad refactor. Preserve per-tab editor/viewer state. Do not impose a mechanical line-count target.

### A-12 — OAuth security hardening

- **Status:** security review follow-up, not a proven exploitable vulnerability.
- **Current source check:** login requests the broad `repo` scope and uses a random CSRF state in a Secure/HttpOnly/SameSite=Lax cookie. The callback validates state and exchanges the code server-side, then redirects the access token in the URL fragment; the client moves it into tab-scoped sessionStorage. No PKCE challenge/verifier or OAuth grant revocation is implemented in the inspected handlers. These are confirmed implementation properties, not proof of an exploitable vulnerability.
- **Next step:** separately review current GitHub OAuth capabilities, least-privilege permissions and logout-vs-revoke UX. Do not change auth flow without compatibility analysis and security tests.

## Regression investigation record format

For each new incident record: symptom; exact known-good and first-bad SHA; first failing test/log; causal code path; confirmed root cause; minimal fix; regression tests; CI run and exact SHA; browser/device verification; status. Mark hypotheses as hypotheses, never as confirmed causes.
