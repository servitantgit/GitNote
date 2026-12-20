# GitNotes — known issues and regression register

Statuses below reflect the latest inspected documentation and main CI on 2026-12-18. Re-check code/tests before acting; this is a triage index, not a substitute for reproduction.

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
- **Next step:** measure profiling baseline with several large binary documents before changing viewer lifecycle or undertaking broad refactoring. Preserve per-tab state.

### A-12 — OAuth security hardening

- **Status:** security review follow-up, not a proven exploitable vulnerability.
- **Known properties:** broad `repo` scope, no PKCE in the reviewed flow, token delivered through URL fragment and stored in tab-scoped sessionStorage; logout removes the local token but does not revoke the GitHub grant.
- **Next step:** separately review current GitHub OAuth capabilities, least-privilege permissions and logout-vs-revoke UX. Do not change auth flow without compatibility analysis and security tests.

## Regression investigation record format

For each new incident record: symptom; exact known-good and first-bad SHA; first failing test/log; causal code path; confirmed root cause; minimal fix; regression tests; CI run and exact SHA; browser/device verification; status. Mark hypotheses as hypotheses, never as confirmed causes.

## A-13 — startup demonstration tab E2E expectations

- **Status:** resolved; verified by CI run `50640446610` on `3e3c6fea4c2d1b88d58efa1f97539eac54ad579b`.
- **Symptom:** Chromium E2E run `50639728165` on `5d410c1125ebbbd454d681efaeb7bda25c83696a` failed 10 tests while 105 passed. Each failure was an assertion that the active note should be an old welcome or migrated user note; the actual active title was `Демонстраційна вкладка`.
- **Known-good baseline:** PR base `0bcab3ecf8840d8c3a6154493167e55188f98b7a` predates the dedicated demo-tab behavior. The exact first introducing commit has not been isolated; `5d410c1` is the first observed failing CI head.
- **Confirmed cause:** startup now opens a dedicated demo note for a fresh workspace and deliberately does not open an arbitrary existing/migrated user document. Several E2E tests still assumed the previous startup selection. The failures were stale test setup/expectations, not failed migration data assertions or an application runtime error.
- **Minimal correction:** update startup-facing assertions in `e2e/editor.spec.ts`, `e2e/migrations.spec.ts`, `e2e/workspace-layout.spec.ts` and `e2e/workspace-tree.spec.ts` to expect the demo tab. Migration tests continue to verify migrated IDs, content, paths, sync metadata and VFS nodes directly in IndexedDB; they no longer infer migration correctness from which note happens to be active.
- **Fix commit:** `d30674d58d98c0fe4bd02083a35b1268e2af3bc3`.
- **Verification:** CI run `50640446610` completed successfully on exact fix SHA `3e3c6fea4c2d1b88d58efa1f97539eac54ad579b`.

## A-14 — legacy welcome note not migrated to demonstration content

- **Status:** superseded by A-16.
- **Original symptom:** the existing onboarding note retained its old title and body.
- **Original cause:** migration was restricted to an exact pristine body match. That condition did not match the user's existing note, so the intended in-place update was skipped.
- **Correction:** see A-16. The migration now identifies the legacy local root document by identity and updates that same record regardless of its body.
- **Earlier fix commit:** `da6f6d2e5f31e00a275737825dfd76cf9f7227b3`; it was insufficient for the user's actual note.


## A-15 — stale welcome-note fixtures after exact-content validation

- **Status:** resolved; fixture correction verified by CI run `50642865298` on `3168026e136d4ea1941b6dbc735fe95818076aff`.
- **Known-good:** `3e3c6fea4c2d1b88d58efa1f97539eac54ad579b` (CI run `50640446610` successful).
- **First-bad:** `6b50e80f7ba10dab7fe4bbe6053ec522afb3a7c3`, which changed welcome-note recognition to exact matching of generated demo and legacy bodies.
- **Symptom:** CI run `50641406312` on merge SHA `e7688e4290215d836c5a67aadc63d2fa8d40bf6d` failed 3 unit assertions in two test files. Startup tests observed a duplicate demo note; logout test passed a shortened legacy note fixture but expected it to be treated as pristine.
- **Causal mechanism:** the startup fixture body was shorter than `DEMONSTRATION_NOTE_CONTENT`, so exact demo matching correctly rejected it and startup created a second note. The logout fixture body was shorter than `LEGACY_WELCOME_NOTE_CONTENT`, so exact legacy matching correctly retained it as user data. The implementation's stricter checks protect edited content and are intentional.
- **Minimal fix:** make the startup fixture use `DEMONSTRATION_NOTE_CONTENT` and the logout fixture use `LEGACY_WELCOME_NOTE_CONTENT`. No production behavior or assertion is weakened.
- **Regression coverage:** existing startup tests assert one canonical demo note; the logout test asserts that only the exact pristine legacy note is excluded. Edited-note tests remain unchanged.
- **Verification:** all five required jobs passed in CI run `50642865298` on exact SHA `3168026e136d4ea1941b6dbc735fe95818076aff`.


## A-16 — migrate the existing welcome note in place regardless of its body

- **Status:** migration logic corrected; full CI for the latest correction is queued.
- **Symptom:** the user's existing `Моя перша нотатка` retained its old title and body after the earlier migration change.
- **Root cause:** `isLegacyPristineWelcomeNote` required an exact match of the entire original body. The user's existing legacy note did not satisfy that check, so startup skipped the update. The previous fallback could create a separate demo note on a fresh workspace, contrary to the approved requirement.
- **Required behavior:** the existing local root welcome document is the document to transform. Preserve its ID and path; replace its title and body in place. Do not create a second note.
- **Minimal correction:** startup uses the identity matcher requiring the legacy title, local workspace, root-level `<id>.md` path, local sync state and no Git base SHA, without comparing the body. The exact-content pristine matcher remains unchanged for logout cleanup so modified demo notes are not discarded.
- **Regression coverage:** a legacy note with a deliberately different body must be updated in place; the startup test asserts the same ID, one resulting note, updated title/body/tab, and no createWelcomeNote/createDocument calls.
- **Regression window:** last verified green baseline `3168026e136d4ea1941b6dbc735fe95818076aff` (CI run `50642865298`); first observed bad commit `26cb532d36c8e021c23edf2c136a0f8ccab79efe` (CI run `50645785515`).
- **Confirmed secondary regression cause:** the first bad commit imported `isLegacyWelcomeNote` but left the call site using the removed `isLegacyPristineWelcomeNote`. Production build failed with TS6133/TS2552; 7 unit tests failed with ReferenceError at `application-startup.ts:66`. Browser tests in Chromium, Firefox and WebKit then failed because startup did not complete and the expected title field was absent. These browser failures are downstream symptoms of the same startup exception, not 24 independent UI defects.
- **Fix commit:** `1bd423010aa5a56bbdea89fcdf9af1b993184800`, changing only the stale predicate call to `isLegacyWelcomeNote`.
- **Verification:** CI run `50651122707` is queued for the exact fix SHA; no green result claimed yet.
