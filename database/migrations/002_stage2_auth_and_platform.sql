-- =============================================================================
-- XQELON AI — Stage 2 PostgreSQL Schema Migration (002_stage2_auth_and_platform)
-- Target Engine: PostgreSQL 15+
-- Fully compatible with 001_initial_schema.sql (uses UUID for user references).
-- Tables: users, user_profiles, sessions, password_reset_tokens, conversations,
--         messages, user_settings, api_providers, system_logs, schema_migrations
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Track applied SQL migrations
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Users (supports USER, ADMIN, OWNER with single-OWNER constraint)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN', 'OWNER')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

-- Upgrade legacy users table from 001_initial_schema.sql if already created
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'USER';
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_role'
  ) THEN
    ALTER TABLE users ADD CONSTRAINT chk_users_role CHECK (role IN ('USER', 'ADMIN', 'OWNER'));
  END IF;
END $$;

-- Enforce at most ONE OWNER account in the database
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_owner
  ON users (role)
  WHERE role = 'OWNER';

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

-- 2. User Profiles
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  locale TEXT NOT NULL DEFAULT 'ru' CHECK (locale IN ('ru', 'en')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Sessions (stores SHA-256 hash of opaque bearer tokens, never plaintext)
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions (token_hash);

-- 4. Password Reset Tokens (single-use, hashed, short TTL)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_expires ON password_reset_tokens (expires_at);

-- 5. User Settings (strictly scoped per user)
CREATE TABLE IF NOT EXISTS user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT 'Пользователь',
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  preferred_language TEXT NOT NULL DEFAULT 'ru' CHECK (preferred_language IN ('ru', 'en')),
  compact_mode BOOLEAN NOT NULL DEFAULT FALSE,
  default_routing_strategy TEXT NOT NULL DEFAULT 'single'
    CHECK (default_routing_strategy IN ('single', 'failover', 'parallel')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Conversations & Messages ownership columns and indexes
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
  ON conversations (user_id, updated_at DESC);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_messages_user_id
  ON messages (user_id);

-- 7. Hybrid Multi-AI Provider Registry
CREATE TABLE IF NOT EXISTS api_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_kind TEXT NOT NULL CHECK (provider_kind IN ('internal_core', 'external_official_api')),
  official_api_type TEXT NOT NULL,
  env_key_name TEXT,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  priority INTEGER NOT NULL DEFAULT 100,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO api_providers (id, name, provider_kind, official_api_type, env_key_name, enabled, priority)
VALUES
  ('xqelon-core', 'XQELON AI Core', 'internal_core', 'Internal Engine (Stage 4+)', NULL, FALSE, 1),
  ('google-gemini', 'Google Gemini API', 'external_official_api', '@google/genai', 'GEMINI_API_KEY', FALSE, 10),
  ('openai', 'OpenAI Responses API', 'external_official_api', 'Official SDK / REST', 'OPENAI_API_KEY', FALSE, 20),
  ('anthropic', 'Anthropic Messages API', 'external_official_api', 'Official SDK / REST', 'ANTHROPIC_API_KEY', FALSE, 30)
ON CONFLICT (id) DO NOTHING;

-- 8. System & Security Logs (never store passwords, tokens, or API keys here)
CREATE TABLE IF NOT EXISTS system_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error', 'security')),
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  request_id TEXT,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_logs_created_at ON system_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_level ON system_logs (level);
CREATE INDEX IF NOT EXISTS idx_system_logs_user_id ON system_logs (user_id);
