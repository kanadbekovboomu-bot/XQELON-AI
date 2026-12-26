-- =============================================================================
-- XQELON AI — Stage 2 Hardening Migration (003_session_refresh_and_csrf)
-- Adds hashed refresh token rotation support to existing sessions table.
-- =============================================================================

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS refresh_token_hash TEXT;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS refresh_expires_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_refresh_token_hash
  ON sessions (refresh_token_hash)
  WHERE refresh_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_refresh_expires_at
  ON sessions (refresh_expires_at)
  WHERE refresh_expires_at IS NOT NULL;
