# GitNotes: OAuth Security Hardening (A-12)

**Repository:** `servitantgit/GitNote`  
**Scope:** A-12 only. Do not start A-11 until A-12 is implemented, reviewed, and verified.  
**Decision:** Use stateless, AES-256-GCM encrypted handoff. Do not add D1, Durable Objects, KV, or other storage infrastructure for this task.

## 1. Mandatory preparation

Before changing code:

1. Read the current versions of:
   - `docs/AGENT.md`
   - `docs/PROJECT-MEMORY.md`
   - `docs/DECISIONS.md`
   - `docs/KNOWN-ISSUES.md`
   - `docs/PROJECT_DOCS.md`
   - `docs/CURRENT-TASK.md`
2. Inspect the current `main` commit and OAuth implementation:
   - `functions/auth/login.js`
   - `functions/auth/callback.js`
   - `src/main.tsx`
   - `src/infrastructure/github/github-session.ts`
   - related logout/session code, Cloudflare Pages configuration, and tests.
3. Treat current `main` as authoritative. The previous security review was based on `5df7569f090112039dd9b584ddce8fc801f02a1e`; confirm any intervening changes.
4. Return a concise implementation plan and identify exact endpoint/cookie behavior before editing. Do not begin broad changes until the plan is reviewed.

Follow the repository regression workflow: establish current behavior, prove root causes from code/tests, make minimal targeted changes, add regression tests, preserve existing tests, and document the exact verified commit.

## 2. Approved architecture and boundaries

Keep these decisions:

- Keep the existing GitHub OAuth App and `repo` scope; private repositories must continue working.
- Do not migrate to a GitHub App.
- Do not rewrite GitHub API transport.
- Do not change repository picker or workspace UX.
- Logout remains local GitNotes logout. It must not revoke the GitHub OAuth grant.
- Do not add grant-revocation UI or a full Backend-for-Frontend (BFF).
- Keep the access token in `sessionStorage` after successful handoff for this iteration.

Implement:
1. OAuth PKCE with S256.
2. Removal of the GitHub access token from the redirect URL.
3. A short-lived encrypted handoff value exchanged through a POST endpoint and bound to an HttpOnly browser cookie.

## 3. Infrastructure decision: stateless encrypted handoff

The repository currently has no `wrangler.toml` and no Cloudflare D1/Durable Object/KV bindings. Production and preview use Pages Functions and the configured `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` secrets.

Do not add a database, Durable Object, KV namespace, binding, migration, or external service for A-12. This decision avoids new Cloudflare Dashboard setup for production and preview.

### Encryption design

- Use authenticated encryption with AES-256-GCM.
- Derive a dedicated 256-bit handoff encryption key from the existing high-entropy `GITHUB_CLIENT_SECRET` using HKDF-SHA-256 and a fixed, documented context/info string dedicated to GitNotes handoff encryption. Do not use the client secret directly as an AES key. Do not expose derived key material.
- Use a fresh cryptographically random 96-bit nonce for every encryption. Never reuse a nonce with the same derived key.
- Encrypt a compact payload containing at least the GitHub access token, issued-at/expiry timestamps, and a binding to the browser handoff session. Authenticate the payload using GCM; reject any authentication failure.
- Keep the encrypted handoff short-lived (target maximum lifetime: 2 minutes). Enforce expiry on the server.
- Do not include the plaintext access token, verifier, client secret, or other credentials in the handoff value.
- Use a separate cryptographically random browser-binding cookie with `__Host-` prefix and attributes `HttpOnly; Secure; SameSite=Lax; Path=/`, no Domain, and a short Max-Age sufficient to complete OAuth and handoff. The encrypted payload must contain a cryptographic binding derived from this cookie (for example, an HMAC-SHA-256 digest using a separately derived HKDF key). The POST endpoint must require the cookie and verify the binding before returning the token.
- Do not reuse the PKCE verifier cookie as the handoff browser-binding cookie unless code inspection proves the lifecycle is safe and the separation remains clear. Prefer distinct cookie names and purposes.
- Clear the browser-binding cookie after successful exchange and on handled terminal failures. Ensure a failed or expired handoff does not leave a long-lived cookie.
- Return generic errors for malformed, expired, wrong-session, or tampered handoffs. Do not reveal which check failed.

### Explicit limitation: replay

This design is **not atomic single-use**. The server is stateless and cannot record that a handoff has already been consumed. Repeating the POST with the same still-valid encrypted handoff and the same browser-binding cookie can return the same token again until expiry or cookie clearing.

This is an accepted limitation for A-12. The security objective is to ensure that stealing the handoff value alone is insufficient to obtain the GitHub token, and that the token itself never appears in the URL. Do not claim that same-browser replay is prevented or that the handoff is one-time/atomic.

A handoff value copied without its HttpOnly browser-binding cookie must be unusable. Same-origin XSS remains a residual risk: malicious script running in the application origin can make authenticated requests and can access the token after the application stores it in `sessionStorage`.

### Brute-force and rate-limit limitation

Do not promise server-side rate limiting: the current Pages Functions setup has no rate-limiting binding/service configured. Use high-entropy cryptographic values, strict input size/format checks, generic responses, and short expiry. Document the lack of dedicated rate limiting as a residual limitation. Do not add infrastructure solely for rate limiting in this task.

## 4. PKCE S256

- Generate a cryptographically secure, high-entropy `code_verifier`.
- Derive `code_challenge` using SHA-256 and base64url encoding.
- Send `code_challenge` and `code_challenge_method=S256` to GitHub.
- Keep the verifier out of URLs, localStorage, and sessionStorage.
- Store it in a short-lived host-only `__Host-` cookie with `HttpOnly; Secure; SameSite=Lax; Path=/`, no Domain, and an appropriate Max-Age.
- Bind verifier and state to the same OAuth attempt. Validate state on callback using a constant-time comparison for equal-length values (or a safe fixed-length digest comparison).
- Include the verifier in the server-side token exchange.
- Clear temporary PKCE/state cookies on success and all handled failure paths.
- Handle missing, malformed, expired, and mismatched state/verifier safely. Do not expose secrets in errors.

Inspect actual Pages Functions runtime behavior before selecting cookie parsing/serialization details.

## 5. Handoff flow

1. Login creates the PKCE verifier, state, and independent browser-binding secret/cookie.
2. GitHub callback validates state and performs the code exchange with the PKCE verifier.
3. Server encrypts the short-lived handoff payload using the stateless design above.
4. Redirect to the app with only the encrypted handoff value in the URL fragment. Never put the GitHub access token or PKCE verifier in any URL.
5. Client reads and immediately removes the fragment from browser history, then POSTs the handoff value to the server endpoint. Do not log it or retain it in persistent browser storage.
6. Server requires the browser-binding cookie, decrypts/authenticates the payload, checks expiry and binding, and returns the token only after all checks pass.
7. Client stores the token in `sessionStorage` as currently designed.
8. Clear the handoff/browser-binding cookie after successful exchange. Keep the existing local session behavior otherwise.

Use POST over HTTPS. Set `Cache-Control: no-store` and restrictive `Referrer-Policy` on relevant auth/handoff responses. Validate request origin/host according to the actual deployment topology and protect the endpoint against CSRF. Ensure the handoff is absent from logs, errors, analytics, and nonessential telemetry.

## 6. Logout behavior

Preserve current behavior:

- Confirm before discarding unsaved changes.
- Clear GitNotes-controlled local workspace/session data.
- Remove the current tab's session token.
- Preserve cross-tab logout notification and cleanup.
- Do not call GitHub token-revocation or authorization-revocation endpoints.
- Add/retain tests proving normal logout does not invoke GitHub revocation.

## 7. Required tests

### PKCE and callback

- Valid S256 challenge/verifier round trip.
- Missing, malformed, expired, and incorrect verifier.
- State mismatch, missing state, and expired state.
- Constant-time state comparison helper behavior where testable.
- Repeated callback / callback replay.
- Cookie names, attributes, Max-Age, and clearing on success/failure.
- No verifier or access token in browser-visible URLs.

### Encrypted handoff

- Successful exchange with the correct browser-binding cookie.
- Reject missing, wrong, or expired browser-binding cookie.
- Reject expired, malformed, tampered, and unknown-format handoff values.
- Reject modified ciphertext, nonce, tag, or payload.
- Reject expired payloads and invalid timestamps.
- Confirm a copied handoff value without its cookie cannot obtain the token.
- Verify that replay with the same cookie before expiry returns the same token: this test documents the explicitly accepted non-single-use behavior, not a desired one-time property.
- Verify no access token in redirect URL, handoff URL value plaintext, logs, or error payloads.
- Verify origin/CSRF checks.
- Verify cache and referrer headers.
- Do not add a fake concurrency test claiming atomic single-use semantics; the selected architecture has no shared state and intentionally does not provide that guarantee.

### Logout

- Local token/session cleanup.
- Cross-tab logout notification and cleanup.
- No GitHub revocation request during ordinary logout.

Preserve existing OAuth/session/E2E tests. Do not delete, skip, weaken, or broadly rewrite tests to obtain a green result. Add regression tests for defects discovered.

## 8. Verification and regression workflow

For the exact final commit:

1. Run targeted OAuth/handoff tests.
2. Run the complete unit suite.
3. Run production build.
4. Run Chromium E2E tests.
5. Run Firefox and WebKit smoke tests where supported by existing setup.
6. Run full required CI and inspect every job, including Cloudflare deployment.
7. Confirm deployment corresponds to the exact verified commit.
8. Review the full diff for unrelated changes, weakened assertions, secrets, and accidental workspace/logout changes.

On CI failure, identify the first actually failing step and inspect its logs. Do not blame later steps that did not run. Do not call a failure flaky until race/runtime causes have been ruled out.

Create a separate PR for A-12. Do not merge automatically.

## 9. Documentation

Update appropriate project documentation with:

- PKCE and encrypted handoff flow.
- Cookie names, attributes, purpose, lifetime, and clearing behavior.
- HKDF key derivation context and AES-GCM nonce/payload format (never the secret or derived key).
- Explicit statement that the handoff is stateless and not atomic single-use; same-browser replay is possible until expiry/cookie clearing.
- Explicit lack of dedicated rate limiting in the current Pages setup.
- CSRF/origin protections and residual XSS/sessionStorage risks.
- Logout semantics: local logout does not revoke the GitHub grant.
- Tests and exact verification results.

Update `docs/CURRENT-TASK.md` consistently. Do not mark A-12 complete until implementation, review, and verification are complete.

## 10. Final report

Provide:

- Implemented flow and changed files.
- Security controls and threats addressed.
- HKDF/AES-GCM and browser-binding details.
- Explicit residual risks: same-browser replay until expiry, no dedicated rate limiting, XSS/sessionStorage exposure.
- Tests and results.
- CI/deployment status and URLs.
- Exact commit SHA and PR URL.
- Incomplete work and reasons.

Distinguish local tests, CI, deployment, and user-side verification. Do not claim success based only on local tests.

---

**Execution rule:** Work only on A-12. First return the concise implementation plan for review. Do not start implementation until the plan is reviewed. Do not merge automatically.
