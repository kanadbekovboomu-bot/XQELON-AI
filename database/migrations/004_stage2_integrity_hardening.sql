-- =============================================================================
-- XQELON AI — Stage 2 Integrity Hardening Migration (004_stage2_integrity_hardening)
-- Target Engine: PostgreSQL 15+
-- Ensures case-insensitive email uniqueness, refresh pair integrity, and
-- optimized composite/partial indexes for sessions, messages, and resets.
-- =============================================================================

-- 1. Enforce case-insensitive email uniqueness (upgrades legacy 001 schema safely)
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
  ON users (LOWER(email))
  WHERE email IS NOT NULL;

-- 2. Ensure refresh_token_hash and refresh_expires_at are always both NULL or both set
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_sessions_refresh_pair'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT chk_sessions_refresh_pair
      CHECK (
        (refresh_token_hash IS NULL AND refresh_expires_at IS NULL)
        OR (refresh_token_hash IS NOT NULL AND refresh_expires_at IS NOT NULL)
      );
  END IF;
END $$;

-- 3. Fast lookup index for active (non-revoked) sessions per user
CREATE INDEX IF NOT EXISTS idx_sessions_active_lookup
  ON sessions (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;

-- 4. Composite index for strictly user-scoped message loading inside conversations
CREATE INDEX IF NOT EXISTS idx_messages_conv_user_created
  ON messages (conversation_id, user_id, created_at ASC);

-- 5. Partial index for unused password reset token lookup
CREATE INDEX IF NOT EXISTS idx_password_reset_active
  ON password_reset_tokens (token_hash, expires_at)
  WHERE used_at IS NULL;
