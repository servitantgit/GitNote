# GitNotes: OAuth Security Hardening (A-12)

**Repository:** `servitantgit/GitNote`  
**Task:** Implement the approved OAuth security hardening described below.  
**Status:** Ready for Muse Spark  
**Scope:** A-12 only. Do not start A-11 until A-12 is implemented, reviewed, and verified.

## 1. Mandatory preparation

Before changing code:

1. Read the current versions of:
   - `docs/AGENT.md`
   - `docs/PROJECT-MEMORY.md`
   - `docs/DECISIONS.md`
   - `docs/KNOWN-ISSUES.md`
   - `docs/PROJECT_DOCS.md`
   - `docs/CURRENT-TASK.md`
2. Inspect the current `main` commit and the OAuth implementation, including:
   - `functions/auth/login.js`
   - `functions/auth/callback.js`
   - `src/main.tsx`
   - `src/infrastructure/github/github-session.ts`
   - related logout/session/storage code and existing tests.
3. Confirm whether the implementation has changed since the security review based on main SHA `5df7569f090112039dd9b584ddce8fc801f02a1e`. Treat the current repository as authoritative.
4. Present a short implementation plan, identify the relevant Cloudflare storage bindings and deployment constraints, and wait for review before making broad changes.

Follow the repository's regression-fix rules: establish the current behavior, prove root causes from code/tests, make minimal targeted changes, add regression tests, preserve existing tests, and document the exact verified commit.

## 2. Approved architecture and boundaries

Keep these decisions:

- Keep the existing GitHub OAuth App.
- Keep the `repo` OAuth scope because GitNotes supports private repositories. Do not replace it with `public_repo`.
- Do not migrate to a GitHub App in this task.
- Do not rewrite the GitHub API transport.
- Keep the existing repository picker and workspace UX.
- Logout remains a local GitNotes session logout. Do not make it revoke the GitHub OAuth grant.
- Do not add a GitHub grant-revocation UI in this PR.
- Do not implement a full Backend-for-Frontend (BFF) or move all GitHub API calls to the server.

The approved security changes are:
1. Add OAuth PKCE using S256.
2. Remove the GitHub access token from the redirect URL and replace it with a short-lived, single-use handoff code.
3. Keep the access token in `sessionStorage` after successful handoff for this iteration.

## 3. PKCE S256

Implement the OAuth authorization-code flow with PKCE:

- Generate a cryptographically secure, high-entropy `code_verifier`.
- Derive the S256 `code_challenge` using SHA-256 and base64url encoding.
- Send `code_challenge` and `code_challenge_method=S256` to GitHub's authorization endpoint.
- Keep the verifier out of URLs, localStorage, and sessionStorage.
- Store the verifier in a short-lived, host-only cookie using the `__Host-` prefix and attributes `HttpOnly; Secure; SameSite=Lax; Path=/` (no Domain attribute). Set an appropriate short Max-Age.
- Bind the verifier to the OAuth attempt and validate the existing `state` value on callback.
- Include the verifier in the server-side token exchange.
- Clear temporary PKCE/state cookies on success and on handled failure paths.
- Handle missing, expired, malformed, or mismatched state/verifier safely. Do not expose secrets in errors.

Check the actual Cloudflare Pages/Workers runtime and cookie behavior used by this repository before choosing implementation details.

## 4. One-time token handoff

The current callback redirects to `/#gh_token=...`, after which client code copies the token into `sessionStorage`. Remove this access-token-in-fragment flow.

Replace it with:

1. After the server successfully exchanges the OAuth code, create a cryptographically random, opaque, one-time handoff code.
2. The browser redirect may contain only this handoff code, never the GitHub access token or PKCE verifier.
3. Give the handoff code a short expiry and bind it to the OAuth attempt/browser session.
4. The client sends the code to a server endpoint using POST over HTTPS.
5. The server atomically consumes the code and returns the token only to the matching session. The client then stores the token in `sessionStorage` as before.
6. Reject expired, unknown, already-consumed, mismatched-session, and malformed codes. Do not reveal whether a particular code exists.
7. Protect the endpoint against CSRF, replay, brute-force attempts, and concurrent requests.
8. Ensure tokens and handoff secrets are absent from redirect URLs, application logs, error messages, and nonessential telemetry.

### Critical storage requirement

Do not implement one-time handoff storage in process memory or a per-isolate map. Cloudflare requests can execute in different isolates/instances.

Do not assume Cloudflare KV provides strongly atomic single-use consumption. Before implementation, inspect the repository's actual Cloudflare bindings and select storage that supports an atomic consume operation, such as a D1 transaction with a conditional delete/consume, a Durable Object, or another demonstrably atomic mechanism already available in the project.

The consume operation must be safe under concurrent requests: for a given code, at most one request may obtain the token. Add a concurrency regression test. Document the selected storage, atomicity mechanism, expiry/cleanup strategy, and any operational binding/migration changes.

Do not add a new external service or infrastructure dependency without first explaining why existing Cloudflare resources cannot meet the requirement.

## 5. Logout behavior

Preserve current logout semantics:

- Confirm before discarding unsaved changes, as currently implemented.
- Clear GitNotes-controlled local workspace/session data as currently implemented.
- Remove the current tab's session token.
- Preserve cross-tab logout notification and cleanup.
- Do not call GitHub token-revocation or authorization-revocation endpoints.
- Add/retain tests proving normal logout does not invoke GitHub revocation.

## 6. Security and implementation requirements

- Use cryptographically secure randomness for state, verifier, and handoff codes.
- Use constant-time comparison where applicable to secret-derived values.
- Validate inputs and enforce strict expiry.
- Make handoff consumption atomic and single-use across isolates and concurrent requests.
- Set appropriate cache and referrer headers on auth and handoff responses (including `Cache-Control: no-store` and restrictive `Referrer-Policy` where applicable).
- Use POST for handoff exchange; do not put the access token in any URL.
- Do not log access tokens, authorization codes, verifiers, handoff codes, cookies, or secrets.
- Keep error responses generic and avoid leaking token/code existence.
- Review origin/host validation and CSRF protections against the app's actual deployment topology.
- Do not treat client-side validation as the security boundary.
- Keep changes narrowly scoped to A-12.

## 7. Required tests

Add tests that exercise the real security invariants, not merely implementation details.

### PKCE and callback

- Valid S256 challenge/verifier round trip.
- Missing, malformed, expired, and incorrect verifier.
- State mismatch and expired state.
- Missing state.
- Repeated callback / callback replay.
- Cookie attributes and clearing behavior on success and failure.
- No verifier or access token in browser-visible URLs.

### Handoff

- Successful exchange for the correct browser/session.
- Expired code.
- Unknown and malformed code.
- Reuse of an already-consumed code.
- Missing or mismatched session.
- Two or more concurrent requests attempting to consume the same code: exactly one succeeds.
- No access token in redirect URL, handoff response before exchange, logs, or error payloads.
- CSRF/origin protections and rate limiting or equivalent abuse controls, according to the existing platform capabilities.
- Expiry and cleanup behavior.

### Logout

- Local token/session cleanup.
- Cross-tab logout notification and cleanup.
- No GitHub revocation request during ordinary logout.

Preserve existing OAuth, session, and E2E tests. Do not delete, skip, weaken, or broadly rewrite tests to obtain a green result. Add a regression test for every defect discovered during implementation.

## 8. Verification and regression workflow

For the exact final commit:

1. Run targeted OAuth and handoff tests.
2. Run the complete unit test suite.
3. Run the production build.
4. Run Chromium E2E tests.
5. Run Firefox and WebKit smoke tests where supported by the existing project setup.
6. Run the full required CI workflow and inspect every job, including the Cloudflare deployment job.
7. Confirm the deployment corresponds to the exact verified commit.
8. Review the complete diff for unrelated changes, weakened assertions, secrets, and accidental changes to workspace/logout behavior.

If CI fails, identify the first actually failing step and inspect its logs. Do not attribute failure to later steps that never ran. Do not dismiss a failure as flaky until a race/runtime defect has been ruled out.

Do not merge the PR automatically. Submit a separate PR for A-12 and leave it for review.

## 9. Documentation

Update the appropriate project documentation with:

- The new OAuth flow, including PKCE and handoff sequence.
- Cookie names, attributes, lifetime, and clearing behavior.
- Handoff storage choice and atomic single-use mechanism.
- Expiry and cleanup behavior.
- CSRF/replay protections.
- Logout semantics and explicit statement that logout does not revoke the GitHub grant.
- Residual risks and limitations, especially continued use of `sessionStorage` for the access token.
- Tests and exact verification results.

Update `docs/CURRENT-TASK.md` consistently with the project's task ordering. Do not mark A-12 complete until implementation, review, and verification are actually complete.

## 10. Final report

In the PR description and final report, provide:

- Summary of the implemented flow.
- Changed files and any Cloudflare binding/migration changes.
- Threats addressed and the concrete controls for each.
- Storage mechanism and proof of atomic single-use consumption.
- Residual risks and limitations.
- Tests run and their results.
- CI run URL/status, including all jobs and deployment.
- Exact commit SHA and PR URL.
- Any work not completed and why.

Do not claim success based only on local tests. Distinguish local tests, CI, deployment, and user-side verification.

---

**Execution rule:** Work only on A-12. First return the concise plan and Cloudflare storage assessment for review. Do not start implementation until that plan is reviewed. Do not merge automatically.