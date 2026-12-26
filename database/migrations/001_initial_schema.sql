-- =============================================================================
-- XQELON AI — Initial PostgreSQL Schema (Migration 001)
-- Target Engine: PostgreSQL 15+
-- Notes: Ready to execute once PostgreSQL instance is provisioned in Stage 2.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users & Preferences
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE,
  display_name TEXT NOT NULL DEFAULT 'Пользователь',
  preferred_language TEXT NOT NULL DEFAULT 'ru' CHECK (preferred_language IN ('ru', 'en')),
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  compact_mode BOOLEAN NOT NULL DEFAULT FALSE,
  default_routing_strategy TEXT NOT NULL DEFAULT 'single'
    CHECK (default_routing_strategy IN ('single', 'failover', 'parallel')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Conversations
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_updated_at
  ON conversations (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_user_id
  ON conversations (user_id);

-- 3. Messages
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'stored' CHECK (status IN ('stored', 'pending_core')),
  provider_id TEXT,
  model_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages (conversation_id, created_at ASC);

-- 4. Future Memory System Entries (Stage 3+)
CREATE TABLE IF NOT EXISTS memory_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('session', 'user', 'project', 'global')),
  memory_key TEXT NOT NULL,
  content TEXT NOT NULL,
  source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_entries_user_scope
  ON memory_entries (user_id, scope);

-- 5. Future AI Provider Registry & Routing Logs (Stage 2+)
CREATE TABLE IF NOT EXISTS ai_routing_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  strategy TEXT NOT NULL CHECK (strategy IN ('single', 'failover', 'parallel')),
  selected_provider_id TEXT NOT NULL,
  selected_model_id TEXT NOT NULL,
  fallback_used BOOLEAN NOT NULL DEFAULT FALSE,
  latency_ms INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'error', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
