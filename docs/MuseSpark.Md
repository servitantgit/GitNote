# GitNotes: OAuth Security Hardening (A-12)

**Repository:** `servitantgit/GitNote`  
**Scope:** A-12 only. Do not start A-11 until A-12 is implemented, reviewed, and verified.  
**Architecture decision:** Use D1-backed, AES-256-GCM encrypted handoff with atomic single-use redemption. The Cloudflare D1 infrastructure has now been provisioned for both production and preview; the previous stateless-only decision is superseded.

## 1. Mandatory preparation

Before changing code:

1. Read the current versions of:
   - `docs/AGENT.md`
   - `docs/PROJECT-MEMORY.md`
   - `docs/DECISIONS.md`
   - `docs/KNOWN-ISSUES.md`
   - relevant sections of `docs/PROJECT_DOCS.md`
   - `docs/CURRENT-TASK.md`
2. Inspect the current `main` head and OAuth implementation:
   - `functions/auth/login.js`
   - `functions/auth/callback.js`
   - `src/main.tsx`
   - `src/infrastructure/github/github-session.ts`
   - related logout/session code, Pages Functions routing/configuration, tests, and existing migration conventions.
3. Verify the current runtime configuration exposes the exact binding and secret names below in both production and preview. Do not print, fetch, echo, or log secret values.
4. Treat current `main` as authoritative. The previous OAuth review was based on an earlier commit; confirm all intervening changes before relying on its conclusions.
5. Return a concise implementation plan for review before editing. Include migration/schema, endpoint contract, cookie lifecycle, atomic redemption SQL, and production/preview verification. Do not begin implementation until the plan is reviewed.

Follow the repository regression workflow: establish current behavior, prove root causes from code/tests, make minimal targeted changes, add regression tests, preserve existing tests, and document the exact verified commit.

## 2. Provisioned Cloudflare infrastructure

The user reports that the following resources have been created and configured in the Cloudflare Pages project `gitnotes`:

| Environment | D1 database | Database UUID | Binding |
|---|---|---|---|
| Production | `gitnotes-oauth-handoff` | `08dde65d-6378-48af-ae9b-517427c862c9` | `OAUTH_HANDOFF_DB` |
| Preview | `gitnotes-oauth-handoff-preview` | `17ee2999-17fb-4d5a-895f-6e88cc225fd6` | `OAUTH_HANDOFF_DB` |

Secret binding:
- `OAUTH_HANDOFF_ENCRYPTION_KEY` exists as a secret in production and preview.
- Each environment has an independent value containing 32 cryptographically random bytes encoded as base64 (44 characters).
- Secret values were intentionally not included in the report. Never request, print, log, commit, or expose them.
- Existing `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` must remain unchanged.
- Both D1 databases are currently empty and have no schema/migrations.
- The user reports that the bindings/secrets take effect on the next deployment for the corresponding environment.

These are user-reported Cloudflare configuration facts, not independently verified by the agent. Verify runtime availability safely during implementation and deployment. Do not recreate databases, rotate secrets, overwrite existing GitHub OAuth credentials, or change domains/build settings/compatibility date without explicit need and approval.

Use the same checked-in SQL migration(s) for both databases, but preserve separate production and preview targets. Follow the repository's existing migration/tooling convention if one exists. If none exists, propose the smallest maintainable migration mechanism in the plan. Do not run a production migration as part of planning. Apply migrations to preview first, verify, then production under the approved deployment procedure. Never assume a successful local migration proves the remote databases have the schema.

Do not add Durable Objects, KV, external storage, or a new service. D1 is the approved shared state for this handoff only.

## 3. Approved architecture and product boundaries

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
2. Remove the GitHub access token from every redirect URL.
3. Exchange a short-lived opaque handoff handle through a POST endpoint.
4. Persist the encrypted handoff record in the environment's D1 database.
5. Atomically consume the record so at most one concurrent redemption can return the token.

## 4. D1-backed encrypted handoff design

### Record and handle

- Generate a cryptographically random opaque handoff handle with at least 256 bits of entropy. The handle is an identifier, not an encrypted token or credential.
- Put only this opaque handle in the redirect URL fragment. Never put the GitHub access token, PKCE verifier, browser-binding secret, or D1 record contents in any URL.
- Store only a cryptographic hash of the handle as the database lookup key; do not store the raw handle.
- Store the encrypted payload, nonce, creation/expiry timestamps, and a cryptographic browser-binding digest in D1. Use strict types/constraints and indexes appropriate to the actual query pattern. Keep the record minimal.
- Target a maximum handoff lifetime of 2 minutes. Enforce expiry in the redemption SQL predicate and in application validation.
- Use an explicit format/version field or authenticated versioning so future format changes fail closed.
- Bind authenticated encryption to relevant context using AES-GCM additional authenticated data (AAD), at minimum the handoff identifier/hash, format version, and expiry. Never accept a record whose metadata does not match the authenticated payload.

### Encryption and browser binding

- Use AES-256-GCM with a fresh cryptographically random 96-bit nonce for every encryption. Never reuse a nonce with the same key.
- Decode `OAUTH_HANDOFF_ENCRYPTION_KEY` strictly as base64 and require exactly 32 decoded bytes. Reject missing, malformed, or incorrectly sized keys at startup/request handling with a safe server error; never fall back to a hard-coded/default key or `GITHUB_CLIENT_SECRET`.
- Production and preview use their independently provisioned keys. Do not copy one environment's key into the other.
- Encrypt a compact payload containing at least the GitHub access token, issued-at/expiry timestamps, and any required protocol version. Do not store plaintext access tokens.
- Generate a separate cryptographically random browser-binding cookie for the handoff. Use a host-only `__Host-` cookie with `HttpOnly; Secure; SameSite=Lax; Path=/`, no Domain, and a short Max-Age sufficient to complete the flow.
- Store a keyed digest of the browser-binding cookie in the D1 row, using a separately derived key (HKDF-SHA-256 with domain-separated context) or an equally sound keyed construction. Do not store the raw cookie value.
- The handoff redemption endpoint must require the browser-binding cookie and compare its digest safely before returning the token.
- Keep PKCE verifier/state cookies separate from the handoff browser-binding cookie unless code inspection proves a shared lifecycle is safe. Prefer distinct cookie names and purposes.
- Clear PKCE/state cookies on all handled terminal callback paths. Clear the handoff browser-binding cookie after successful redemption and on handled terminal failures. Ensure cookie attributes are correct on both set and clear operations.
- Return generic client errors for malformed, unknown, expired, wrong-session, already-consumed, or tampered handles. Do not reveal which validation failed.

### Atomic single-use redemption

D1 must provide the one-time guarantee. Do not implement this as a separate SELECT followed by DELETE/UPDATE: concurrent requests could both read the row before either consumes it.

Use one guarded conditional state-transition statement that both validates and consumes the row, for example:

```sql
DELETE FROM oauth_handoffs
WHERE handle_hash = ?
  AND browser_binding_hash = ?
  AND expires_at > ?
RETURNING ciphertext, nonce, issued_at, expires_at, format_version;
```

Adapt names/types to the actual migration. The exact statement must be executed as one D1 prepared statement. Only the request that receives the deleted row may decrypt and return the token. Concurrent requests using the same handle and cookie must result in exactly one successful redemption; all others must receive the generic invalid/expired response. A wrong cookie must not consume the legitimate row. Expired records may be cleaned up opportunistically or by a bounded cleanup strategy, but cleanup must not create an alternate redemption path.

Cloudflare D1 documentation explicitly recommends a single guarded `UPDATE ... WHERE ... RETURNING` statement for atomic conditional state transitions and states that separate read-then-write requests create a race. D1 also supports `DELETE ... RETURNING` through its SQLite-compatible SQL interface; verify the chosen statement against the project's actual D1 runtime and tests before relying on it. Do not use manual `BEGIN`/`COMMIT` through the Worker binding.  
Reference: [Cloudflare D1 conditional atomic updates](https://developers.cloudflare.com/d1/best-practices/query-d1/) and [D1 SQL transactions](https://developers.cloudflare.com/d1/sql-api/sql-statements/).

If the chosen D1 runtime or SQL dialect does not support the proposed atomic delete-returning statement, stop and present a tested alternative using a single guarded `UPDATE ... WHERE ... RETURNING` transition (for example, pending → consumed). Do not silently fall back to SELECT-then-write.

### Failure handling and residual risks

- A handoff handle copied without the matching HttpOnly browser-binding cookie must be unusable.
- A handle may be redeemed at most once, including under concurrent requests. This is a required guarantee, not an aspirational test.
- A successful database consume followed by a decryption/runtime failure leaves the handle consumed. Fail closed; do not restore or reissue the token from that record.
- Handle D1 errors/timeouts without returning tokens, leaking row contents, or bypassing consumption. Do not retry a possibly completed redemption in a way that can return a second token.
- Do not log handles, cookies, access tokens, ciphertext, or decrypted payloads. Redact sensitive request fields from diagnostics.
- Same-origin XSS remains a residual risk: malicious script running in the application origin can make authenticated requests and can access the token after the application stores it in `sessionStorage`.
- D1 provides the one-time redemption state, not protection against XSS or compromise of the Cloudflare account/secrets.

### Rate limiting

Do not claim dedicated rate limiting exists unless it is actually implemented and tested. The presence of D1 alone does not automatically provide rate limiting. For this task, use high-entropy handles, strict input size/format validation, short expiry, generic responses, origin/CSRF checks, and safe failure behavior. If Muse proposes D1-backed attempt throttling, it must be separately justified in the plan, bounded in storage/cleanup cost, tested, and kept within A-12 scope; do not add it speculatively.

## 5. PKCE S256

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

## 6. End-to-end handoff flow

1. Login creates the PKCE verifier, state, and independent browser-binding secret/cookie.
2. GitHub callback validates state and performs the authorization-code exchange with the PKCE verifier.
3. Server validates the GitHub token response and encrypts the compact handoff payload using AES-256-GCM.
4. Server inserts the hashed opaque handle, ciphertext, nonce, binding digest, timestamps, and version into the correct environment's D1 database.
5. Only after the D1 insert succeeds, redirect to the app with the opaque handle in the URL fragment. Never include the access token or PKCE verifier in the URL. If insertion fails, do not redirect with a usable handle; return a safe error and clear temporary cookies.
6. Client reads the fragment and immediately removes it from browser history, then POSTs the handle to the redemption endpoint. Do not log it or retain it in persistent browser storage.
7. Server validates method, content type, request origin/host, input size/format, and browser-binding cookie.
8. Server atomically consumes the matching, unexpired D1 row with one guarded DELETE/UPDATE ... RETURNING statement. A missing returned row is a generic failure.
9. Server authenticates/decrypts the consumed ciphertext, validates version, timestamps, and AAD, then returns the token with `Cache-Control: no-store` and restrictive `Referrer-Policy`.
10. Client stores the token in `sessionStorage` as currently designed and continues the existing GitHub session flow.
11. Clear the browser-binding cookie after successful exchange. Preserve existing local session behavior otherwise.

Use POST over HTTPS. Protect the endpoint against CSRF using strict Origin/host validation appropriate to the actual production and preview domains, plus the existing cookie SameSite policy. Do not accept arbitrary origins or wildcard CORS. Ensure the handle is absent from logs, errors, analytics, and nonessential telemetry.

## 7. Logout behavior

Preserve current behavior:

- Confirm before discarding unsaved changes.
- Clear GitNotes-controlled local workspace/session data.
- Remove the current tab's session token.
- Preserve cross-tab logout notification and cleanup.
- Do not call GitHub token-revocation or authorization-revocation endpoints.
- Add/retain tests proving normal logout does not invoke GitHub revocation.

## 8. Required tests

### Migration and environment configuration

- Migration creates the minimal handoff table/indexes and enforces required constraints.
- Migration applies cleanly to an empty local/test D1 database.
- Same migration applies independently to preview and production databases.
- Runtime fails closed when `OAUTH_HANDOFF_DB` or `OAUTH_HANDOFF_ENCRYPTION_KEY` is missing/malformed.
- Verify production and preview use their respective D1 bindings and independent secrets without exposing secret values.
- No migration or test accidentally targets production when preview/local was intended.

### PKCE and callback

- Valid S256 challenge/verifier round trip.
- Missing, malformed, expired, and incorrect verifier.
- State mismatch, missing state, and expired state.
- Constant-time state comparison helper behavior where testable.
- Repeated callback / callback replay.
- Cookie names, attributes, Max-Age, and clearing on success/failure.
- No verifier or access token in browser-visible URLs.

### Encrypted D1 handoff

- Successful exchange with the correct browser-binding cookie.
- Reject missing, wrong, or expired browser-binding cookie.
- Reject unknown, expired, malformed, tampered, and already-consumed handles.
- Reject modified ciphertext, nonce, tag, AAD, metadata, or payload.
- Reject invalid timestamps and unsupported format versions.
- Confirm a copied handle without its cookie cannot obtain the token.
- Confirm a wrong cookie does not consume the legitimate handoff row.
- Confirm a valid handoff is removed/marked consumed atomically before token return.
- Deterministic concurrent redemption test: launch at least two requests for the same handle and cookie against the same D1 test database; assert exactly one receives the token and every other request fails generically. Use synchronization/gates rather than arbitrary sleeps where possible.
- Confirm a second redemption after a successful first redemption fails.
- Confirm a decryption failure after consumption does not make the record redeemable again.
- Verify no access token, verifier, cookie, handle, ciphertext, or decrypted payload appears in URLs, logs, diagnostics, or error bodies.
- Verify Origin/CSRF checks and cache/referrer headers.
- Test D1 unavailable/timeout/error paths and prove they fail closed without token fallback or duplicate delivery.

### Logout

- Local token/session cleanup.
- Cross-tab logout notification and cleanup.
- No GitHub revocation request during ordinary logout.

Preserve existing OAuth/session/E2E tests. Do not delete, skip, weaken, or broadly rewrite tests to obtain a green result. Add regression tests for defects discovered. Do not use mocks alone for the concurrency guarantee; include a real local D1/SQLite-compatible integration test and exercise the deployed D1 path in preview.

## 9. Verification and regression workflow

For the exact final commit:

1. Run targeted OAuth/handoff tests.
2. Run migration tests against a fresh local/test D1 database.
3. Run the complete unit suite.
4. Run production build.
5. Run Chromium E2E tests.
6. Run Firefox and WebKit smoke tests where supported by existing setup.
7. Apply migration to preview D1 and verify schema/readiness without exposing secrets.
8. Deploy to preview and run end-to-end OAuth handoff checks there, including concurrent redemption.
9. Only after preview verification and the approved production deployment procedure, apply the same migration to production D1 and verify production binding/schema. Do not perform production OAuth tests that create or consume real user credentials without explicit authorization.
10. Run full required CI and inspect every job, including Cloudflare deployment.
11. Confirm deployment corresponds to the exact verified commit.
12. Review the full diff for unrelated changes, weakened assertions, secrets, and accidental workspace/logout changes.

On CI failure, identify the first actually failing step and inspect its logs. Do not blame later steps that did not run. Do not call a failure flaky until race/runtime causes have been ruled out.

Create a separate PR for A-12. Do not merge automatically.

## 10. Documentation

Update appropriate project documentation with:

- PKCE and D1-backed encrypted handoff flow.
- Migration filename/schema and exact table/index semantics.
- Production/preview binding names and database separation; do not document secret values.
- Cookie names, attributes, purpose, lifetime, and clearing behavior.
- AES-GCM key format, nonce/AAD/payload format (never the secret or derived key).
- Atomic one-time redemption mechanism and concurrency guarantee, including the exact guarded SQL transition.
- Cleanup/expiry behavior and D1 failure semantics.
- Origin/CSRF protections and residual XSS/sessionStorage risks.
- Whether rate limiting is or is not implemented.
- Logout semantics: local logout does not revoke the GitHub grant.
- Tests and exact verification results.

Update `docs/CURRENT-TASK.md` consistently. Do not mark A-12 complete until implementation, review, preview verification, required CI, and approved deployment steps are complete.

## 11. Final report

Provide:

- Implemented flow and changed files.
- Migration/schema and D1 atomic-consume mechanism.
- Security controls and threats addressed.
- Cookie, AES-GCM, AAD, and browser-binding details.
- Production/preview configuration verification (names/status only; never values).
- Tests and results, including the real concurrency test.
- CI/deployment status and URLs.
- Exact commit SHA and PR URL.
- Incomplete work and reasons.
- Explicit residual risks, including XSS/sessionStorage exposure and any rate-limiting gap.

Distinguish local tests, preview D1 verification, CI, deployment, and user-side verification. Do not claim success based only on local tests.

---

**Execution rule:** Work only on A-12. First return the concise implementation plan for review. Do not start implementation until the plan is reviewed. Do not merge automatically.
