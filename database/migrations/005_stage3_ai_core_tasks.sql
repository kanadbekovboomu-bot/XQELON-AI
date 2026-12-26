-- =============================================================================
-- XQELON AI — Stage 3: Own AI Core Persistence (Migration 005)
-- Additive only: preserves all 12 existing Stage 1/2 tables and data.
-- Adds: ai_tasks, ai_task_plans, ai_task_subtasks, ai_task_approvals,
--       ai_task_checkpoints, ai_task_events
-- =============================================================================

-- 1. Core Tasks (root record for every coordinated request)
CREATE TABLE IF NOT EXISTS ai_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN (
      'pending',
      'analyzing',
      'planned',
      'queued',
      'running',
      'awaiting_approval',
      'completed',
      'completed_partial',
      'failed',
      'cancelled'
    )
  ),
  intent TEXT NOT NULL DEFAULT 'conversation',
  complexity TEXT NOT NULL DEFAULT 'simple' CHECK (
    complexity IN ('simple', 'moderate', 'complex', 'critical')
  ),
  complexity_score INTEGER NOT NULL DEFAULT 10 CHECK (
    complexity_score BETWEEN 0 AND 100
  ),
  requires_external_ai BOOLEAN NOT NULL DEFAULT FALSE,
  requires_human_approval BOOLEAN NOT NULL DEFAULT FALSE,
  risk_level TEXT NOT NULL DEFAULT 'low' CHECK (
    risk_level IN ('low', 'medium', 'high', 'critical')
  ),
  analysis_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB,
  error_message TEXT,
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_user_created
  ON ai_tasks (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_status
  ON ai_tasks (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_conversation
  ON ai_tasks (conversation_id)
  WHERE conversation_id IS NOT NULL;

-- 2. Task Execution Plans (versioned DAG plan per task)
CREATE TABLE IF NOT EXISTS ai_task_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL UNIQUE REFERENCES ai_tasks(id) ON DELETE CASCADE,
  strategy TEXT NOT NULL CHECK (
    strategy IN ('local_deterministic', 'hybrid_handoff', 'approval_guarded')
  ),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  execution_order JSONB NOT NULL DEFAULT '[]'::jsonb,
  waves_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Task Subtasks (ordered nodes with dependencies, retry policy, timeout)
CREATE TABLE IF NOT EXISTS ai_task_subtasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES ai_task_plans(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  order_index INTEGER NOT NULL CHECK (order_index >= 0),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  executor_kind TEXT NOT NULL CHECK (
    executor_kind IN ('core_internal', 'agent_reserved', 'external_ai_bridge', 'human_approval')
  ),
  depends_on JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN (
      'pending',
      'queued',
      'running',
      'awaiting_approval',
      'completed',
      'skipped',
      'external_ai_required',
      'failed',
      'cancelled'
    )
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_retries INTEGER NOT NULL DEFAULT 1 CHECK (max_retries BETWEEN 0 AND 5),
  timeout_ms INTEGER NOT NULL DEFAULT 10000 CHECK (timeout_ms BETWEEN 500 AND 120000),
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  approval_reason TEXT,
  output_json JSONB,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  UNIQUE (task_id, step_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_task_subtasks_task_order
  ON ai_task_subtasks (task_id, order_index ASC);

CREATE INDEX IF NOT EXISTS idx_ai_task_subtasks_status
  ON ai_task_subtasks (task_id, status);

-- 4. Human Approval Requests (safety gate for high-risk or irreversible actions)
CREATE TABLE IF NOT EXISTS ai_task_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  subtask_id UUID NOT NULL REFERENCES ai_task_subtasks(id) ON DELETE CASCADE,
  requested_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decided_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('medium', 'high', 'critical')),
  risk_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  action_summary TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'cancelled')
  ),
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_task_approvals_task
  ON ai_task_approvals (task_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_task_approvals_pending
  ON ai_task_approvals (requested_by_user_id, status)
  WHERE status = 'pending';

-- 5. Checkpoints (execution snapshots for recovery & observability)
CREATE TABLE IF NOT EXISTS ai_task_checkpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  subtask_id UUID REFERENCES ai_task_subtasks(id) ON DELETE SET NULL,
  sequence_no INTEGER NOT NULL CHECK (sequence_no >= 1),
  state_status TEXT NOT NULL,
  completed_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, sequence_no)
);

CREATE INDEX IF NOT EXISTS idx_ai_task_checkpoints_task_seq
  ON ai_task_checkpoints (task_id, sequence_no ASC);

-- 6. Execution History Events (immutable audit trail per task)
CREATE TABLE IF NOT EXISTS ai_task_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  subtask_id UUID REFERENCES ai_task_subtasks(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info' CHECK (
    level IN ('info', 'warn', 'error', 'security')
  ),
  message TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_task_events_task_created
  ON ai_task_events (task_id, created_at ASC);
