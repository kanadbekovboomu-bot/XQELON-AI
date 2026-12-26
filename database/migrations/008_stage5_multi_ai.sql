-- =============================================================================
-- XQELON AI — Stage 5: Multi-AI System (Migration 008)
-- Additive schema linked to existing users, ai_tasks, api_providers, ai_models.
-- Does NOT duplicate any existing tables or modify Stage 1-4 data.
-- =============================================================================

-- 1. Collective Multi-AI Runs
CREATE TABLE IF NOT EXISTS multi_ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_ai_task_id UUID REFERENCES ai_tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  collective_required BOOLEAN NOT NULL DEFAULT TRUE,
  collective_reason TEXT NOT NULL DEFAULT '',
  strategy TEXT NOT NULL DEFAULT 'parallel_independent'
    CHECK (strategy IN ('parallel_independent', 'phased_dag')),
  max_concurrency INTEGER NOT NULL DEFAULT 2 CHECK (max_concurrency BETWEEN 1 AND 4),
  timeout_ms INTEGER NOT NULL DEFAULT 10000 CHECK (timeout_ms BETWEEN 500 AND 60000),
  max_retries INTEGER NOT NULL DEFAULT 1 CHECK (max_retries BETWEEN 0 AND 2),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'planning', 'running', 'comparing', 'verifying', 'synthesizing',
      'completed', 'completed_with_conflicts', 'completed_partial', 'failed', 'cancelled'
    )),
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  force_mock_mode BOOLEAN NOT NULL DEFAULT TRUE CHECK (force_mock_mode = TRUE),
  execution_mode TEXT NOT NULL DEFAULT 'mock_dry_run'
    CHECK (execution_mode IN ('mock_dry_run')),
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_runs_user_created
  ON multi_ai_runs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_multi_ai_runs_source_task
  ON multi_ai_runs (source_ai_task_id)
  WHERE source_ai_task_id IS NOT NULL;

-- 2. Subtasks inside a Multi-AI run
CREATE TABLE IF NOT EXISTS multi_ai_subtasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  order_index INTEGER NOT NULL CHECK (order_index >= 0),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  required_capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  depends_on_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled', 'skipped')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_retries INTEGER NOT NULL DEFAULT 1 CHECK (max_retries BETWEEN 0 AND 2),
  timeout_ms INTEGER NOT NULL DEFAULT 10000 CHECK (timeout_ms BETWEEN 500 AND 60000),
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  UNIQUE (run_id, step_key)
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_subtasks_run_order
  ON multi_ai_subtasks (run_id, order_index ASC);

-- 3. Assigned Multi-AI participants (chosen via existing IntelligentModelRouter)
CREATE TABLE IF NOT EXISTS multi_ai_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  subtask_id UUID NOT NULL REFERENCES multi_ai_subtasks(id) ON DELETE CASCADE,
  role_label TEXT NOT NULL,
  provider_id TEXT NOT NULL REFERENCES api_providers(id) ON DELETE RESTRICT,
  model_id TEXT NOT NULL REFERENCES ai_models(id) ON DELETE RESTRICT,
  fallback_used BOOLEAN NOT NULL DEFAULT FALSE,
  selection_reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'assigned', 'running', 'completed', 'failed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_participants_run
  ON multi_ai_participants (run_id, created_at ASC);

-- 4. Independent model results (strictly mock in Stage 5)
CREATE TABLE IF NOT EXISTS multi_ai_model_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  subtask_id UUID NOT NULL REFERENCES multi_ai_subtasks(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES multi_ai_participants(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES api_providers(id) ON DELETE RESTRICT,
  model_id TEXT NOT NULL REFERENCES ai_models(id) ON DELETE RESTRICT,
  content TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('success', 'error', 'cancelled', 'blocked')),
  is_mock BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_mock = TRUE),
  latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0),
  input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  error_code TEXT,
  error_message TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_results_run
  ON multi_ai_model_results (run_id, created_at ASC);

-- 5. Comparison reports
CREATE TABLE IF NOT EXISTS multi_ai_comparisons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL UNIQUE REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  matching_claims_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  contradictions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  incomplete_results_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_parts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  task_alignment_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  honest_disclaimer TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Verification Engine reports
CREATE TABLE IF NOT EXISTS multi_ai_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  result_id UUID REFERENCES multi_ai_model_results(id) ON DELETE CASCADE,
  passed BOOLEAN NOT NULL,
  structure_valid BOOLEAN NOT NULL,
  completeness_passed BOOLEAN NOT NULL,
  has_contradictions BOOLEAN NOT NULL,
  requires_extra_check BOOLEAN NOT NULL,
  checks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rejection_reasons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  consensus_warning TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_verifications_run
  ON multi_ai_verifications (run_id, created_at ASC);

-- 7. Conflicts & Resolution History
CREATE TABLE IF NOT EXISTS multi_ai_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  conflict_key TEXT NOT NULL,
  topic TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  claims_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_data TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'needs_verification', 'escalated_to_user', 'resolved')),
  resolution_note TEXT,
  resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (run_id, conflict_key)
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_conflicts_run
  ON multi_ai_conflicts (run_id, status);

-- 8. Synthesized Results
CREATE TABLE IF NOT EXISTS multi_ai_syntheses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL UNIQUE REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  combined_points_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  important_details_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  uncertainties_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  unresolved_conflict_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  deduplicated_count INTEGER NOT NULL DEFAULT 0 CHECK (deduplicated_count >= 0),
  sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_mock BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_mock = TRUE),
  honest_disclaimer TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Execution History Events
CREATE TABLE IF NOT EXISTS multi_ai_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES multi_ai_runs(id) ON DELETE CASCADE,
  subtask_id UUID REFERENCES multi_ai_subtasks(id) ON DELETE SET NULL,
  participant_id UUID REFERENCES multi_ai_participants(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error', 'security')),
  message TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_multi_ai_events_run_created
  ON multi_ai_events (run_id, created_at ASC);
