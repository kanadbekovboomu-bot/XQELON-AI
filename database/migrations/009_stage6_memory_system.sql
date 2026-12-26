-- =============================================================================
-- XQELON AI — Stage 6: Memory System (Migration 009)
-- Target Engine: PostgreSQL 15+ (verified on PostgreSQL 17.2 Prisma Postgres)
-- Additive only: reuses and extends existing memory_entries table without
-- dropping or breaking Stages 1-5 tables.
-- =============================================================================

-- 1. Project Memory Containers
CREATE TABLE IF NOT EXISTS memory_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  goals TEXT NOT NULL DEFAULT '',
  tech_stack JSONB NOT NULL DEFAULT '[]'::jsonb,
  architecture_decisions JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_stage TEXT NOT NULL DEFAULT '',
  completed_tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  remaining_tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  constraints JSONB NOT NULL DEFAULT '[]'::jsonb,
  change_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_projects_user_updated
  ON memory_projects (user_id, updated_at DESC);

-- 2. Extend existing memory_entries table additively (no duplication!)
ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES memory_projects(id) ON DELETE CASCADE;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'fact';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_memory_entries_category'
  ) THEN
    ALTER TABLE memory_entries
      ADD CONSTRAINT chk_memory_entries_category
      CHECK (category IN ('preference', 'fact', 'decision', 'project_context', 'temporary', 'workflow', 'constraint'));
  END IF;
END $$;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_memory_entries_status'
  ) THEN
    ALTER TABLE memory_entries
      ADD CONSTRAINT chk_memory_entries_status
      CHECK (status IN ('active', 'superseded', 'contradicted', 'expired', 'archived'));
  END IF;
END $$;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS confidence NUMERIC(3,2) NOT NULL DEFAULT 0.80;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_memory_entries_confidence'
  ) THEN
    ALTER TABLE memory_entries
      ADD CONSTRAINT chk_memory_entries_confidence
      CHECK (confidence >= 0 AND confidence <= 1);
  END IF;
END $$;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS is_sensitive BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS sensitive_consent_granted BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS untrusted_flag BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS untrusted_patterns JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS keywords JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS content_hash TEXT NOT NULL DEFAULT '';

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS last_confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS superseded_by_id UUID REFERENCES memory_entries(id) ON DELETE SET NULL;

ALTER TABLE memory_entries
  ADD COLUMN IF NOT EXISTS contradiction_group_id TEXT;

CREATE INDEX IF NOT EXISTS idx_memory_entries_user_status_scope
  ON memory_entries (user_id, status, scope, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_memory_entries_user_project
  ON memory_entries (user_id, project_id)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_memory_entries_user_hash
  ON memory_entries (user_id, content_hash)
  WHERE content_hash <> '';

CREATE INDEX IF NOT EXISTS idx_memory_entries_expires_at
  ON memory_entries (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_memory_entries_fts_simple
  ON memory_entries USING GIN (
    to_tsvector('simple', coalesce(memory_key, '') || ' ' || coalesce(content, ''))
  );

-- 3. Memory Entry Change History (cascades cleanly on deletion)
CREATE TABLE IF NOT EXISTS memory_entry_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id UUID NOT NULL REFERENCES memory_entries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (
    action IN ('created', 'updated', 'confirmed', 'merged', 'superseded', 'contradicted', 'expired', 'restored')
  ),
  previous_content TEXT,
  new_content TEXT,
  previous_status TEXT,
  new_status TEXT,
  reason TEXT NOT NULL DEFAULT '',
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_entry_history_entry
  ON memory_entry_history (entry_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_memory_entry_history_user
  ON memory_entry_history (user_id, created_at DESC);

-- 4. Per-User Memory Privacy & Consent Settings
-- Privacy-by-default: long-term & project memory remain disabled until explicit consent.
CREATE TABLE IF NOT EXISTS memory_user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  memory_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  short_term_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  long_term_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  project_memory_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  allow_sensitive_memory BOOLEAN NOT NULL DEFAULT FALSE,
  consent_accepted_at TIMESTAMPTZ,
  enabled_categories JSONB NOT NULL DEFAULT '["preference","fact","decision","project_context","temporary","workflow","constraint"]'::jsonb,
  default_ttl_hours INTEGER NOT NULL DEFAULT 24 CHECK (default_ttl_hours >= 1 AND default_ttl_hours <= 8760),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Tracked Memory Contradictions (never silently overwrite conflicting memories)
CREATE TABLE IF NOT EXISTS memory_contradictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id UUID REFERENCES memory_projects(id) ON DELETE CASCADE,
  entry_a_id UUID NOT NULL REFERENCES memory_entries(id) ON DELETE CASCADE,
  entry_b_id UUID NOT NULL REFERENCES memory_entries(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'resolved_keep_a', 'resolved_keep_b', 'resolved_keep_both', 'dismissed')
  ),
  resolution_note TEXT,
  resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_memory_contradictions_distinct_entries CHECK (entry_a_id <> entry_b_id)
);

CREATE INDEX IF NOT EXISTS idx_memory_contradictions_user_status
  ON memory_contradictions (user_id, status, updated_at DESC);
