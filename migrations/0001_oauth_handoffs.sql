-- A-12 OAuth handoff records. Apply to preview D1 first, then production.
-- Only hashes of the handle/browser-binding cookie and AES-256-GCM ciphertext
-- are stored; plaintext tokens never reach D1.
CREATE TABLE IF NOT EXISTS oauth_handoffs (
  handle_hash TEXT PRIMARY KEY,
  browser_binding_hash TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  nonce TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  format_version INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_handoffs_expires_at
  ON oauth_handoffs (expires_at);
