-- =============================================================================
-- XQELON AI — Stage 4: AI Model Router, Registry, Policy & Usage (Migration 006)
-- Additive & backward-compatible: extends existing api_providers & ai_routing_audit
-- without duplicating tables or dropping data.
-- Adds: ai_models, ai_routing_policies, ai_usage_records
-- =============================================================================

-- 1. Safely extend existing api_providers table (from Migration 002)
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS is_paid BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS allow_paid_calls BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS max_requests_per_day INTEGER NOT NULL DEFAULT 100;
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS max_cost_usd_per_day NUMERIC(12, 6) NOT NULL DEFAULT 0;
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS timeout_ms INTEGER NOT NULL DEFAULT 15000;
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS health_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
ALTER TABLE api_providers ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_api_providers_health_status') THEN
    ALTER TABLE api_providers ADD CONSTRAINT chk_api_providers_health_status
      CHECK (health_status IN ('unknown', 'ready_mock', 'awaiting_key', 'disabled', 'error'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_api_providers_timeout_ms') THEN
    ALTER TABLE api_providers ADD CONSTRAINT chk_api_providers_timeout_ms
      CHECK (timeout_ms BETWEEN 500 AND 120000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_api_providers_daily_limits') THEN
    ALTER TABLE api_providers ADD CONSTRAINT chk_api_providers_daily_limits
      CHECK (max_requests_per_day >= 0 AND max_cost_usd_per_day >= 0);
  END IF;
END $$;

UPDATE api_providers
SET is_paid = FALSE,
    notes = 'Внутреннее детерминированное ядро XQELON AI (не обученная LLM).'
WHERE id = 'xqelon-core';

INSERT INTO api_providers (
  id, name, provider_kind, official_api_type, env_key_name, enabled, is_paid, allow_paid_calls, priority, notes
)
VALUES (
  'custom-official-api',
  'Другие официальные API',
  'external_official_api',
  'Model-Independent Official REST Adapter',
  'CUSTOM_AI_API_KEY',
  FALSE,
  TRUE,
  FALSE,
  40,
  'Расширяемый шаблон адаптера для будущих официальных провайдеров. По умолчанию отключён.'
)
ON CONFLICT (id) DO NOTHING;

-- 2. Model Catalog & Capability Registry (new table)
CREATE TABLE IF NOT EXISTS ai_models (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES api_providers(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  capabilities_verified BOOLEAN NOT NULL DEFAULT FALSE,
  context_window INTEGER NOT NULL DEFAULT 0 CHECK (context_window >= 0),
  max_output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (max_output_tokens >= 0),
  supports_streaming BOOLEAN NOT NULL DEFAULT FALSE,
  is_paid BOOLEAN NOT NULL DEFAULT TRUE,
  input_cost_per_1k_usd NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (input_cost_per_1k_usd >= 0),
  output_cost_per_1k_usd NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (output_cost_per_1k_usd >= 0),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  priority INTEGER NOT NULL DEFAULT 100,
  source_note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_models_provider ON ai_models (provider_id, priority ASC);

-- Seed conservative, officially documented model contracts (all disabled by default)
INSERT INTO ai_models (
  id, provider_id, display_name, description, capabilities_json, capabilities_verified,
  context_window, max_output_tokens, supports_streaming, is_paid,
  input_cost_per_1k_usd, output_cost_per_1k_usd, enabled, priority, source_note
)
VALUES
  (
    'xqelon-core-coordinator-v1',
    'xqelon-core',
    'XQELON Core Coordinator (без LLM)',
    'Локальный детерминированный координатор: анализ, планирование, контроль рисков и маршрутизация.',
    '["text", "analysis"]'::jsonb,
    TRUE,
    32000,
    4096,
    FALSE,
    FALSE,
    0,
    0,
    TRUE,
    1,
    'Встроенный модуль этапа 3 (реальные токены LLM не тратит).'
  ),
  (
    'gemini-2.5-flash',
    'google-gemini',
    'Gemini 2.5 Flash (адаптер)',
    'Официальный контракт @google/genai. Реальные вызовы отключены на этапе 4 (mock-режим).',
    '["text", "coding", "analysis", "documents", "images", "audio", "video", "multimodal"]'::jsonb,
    FALSE,
    1048576,
    65536,
    TRUE,
    TRUE,
    0.0003,
    0.0025,
    FALSE,
    10,
    'Google Gemini API (@google/genai) — проверка точных лимитов/тарифов перед включением в production.'
  ),
  (
    'gemini-2.5-pro',
    'google-gemini',
    'Gemini 2.5 Pro (адаптер)',
    'Сложные рассуждения, код и большие документы через официальный @google/genai (mock-режим).',
    '["text", "coding", "analysis", "documents", "images", "audio", "video", "multimodal"]'::jsonb,
    FALSE,
    1048576,
    65536,
    TRUE,
    TRUE,
    0.00125,
    0.01,
    FALSE,
    15,
    'Google Gemini API (@google/genai) — реальные платные вызовы отключены по умолчанию.'
  ),
  (
    'openai-responses-general',
    'openai',
    'OpenAI Responses Model (адаптер)',
    'Официальный контракт OpenAI Responses API. Конкретный model ID задаётся при включении (mock-режим).',
    '["text", "coding", "analysis", "documents", "images", "multimodal"]'::jsonb,
    FALSE,
    128000,
    16384,
    TRUE,
    TRUE,
    0.0025,
    0.01,
    FALSE,
    20,
    'OpenAI Responses API — подтвердите актуальный ID модели и тариф перед включением.'
  ),
  (
    'anthropic-messages-general',
    'anthropic',
    'Anthropic Messages Model (адаптер)',
    'Официальный контракт Anthropic Messages API для текста, кода, анализа и документов (mock-режим).',
    '["text", "coding", "analysis", "documents", "images"]'::jsonb,
    FALSE,
    200000,
    8192,
    TRUE,
    TRUE,
    0.003,
    0.015,
    FALSE,
    30,
    'Anthropic Messages API — подтвердите актуальный ID модели и тариф перед включением.'
  ),
  (
    'custom-official-text',
    'custom-official-api',
    'Custom Official API Model (шаблон)',
    'Базовый шаблон для подключения совместимого официального внешнего провайдера в будущем.',
    '["text", "analysis"]'::jsonb,
    FALSE,
    32000,
    4096,
    FALSE,
    TRUE,
    0,
    0,
    FALSE,
    90,
    'Возможности намеренно ограничены до подтверждения конкретным провайдером.'
  )
ON CONFLICT (id) DO NOTHING;

-- 3. Routing & Cost Control Policies (global default user_id IS NULL + per-user overrides)
CREATE TABLE IF NOT EXISTS ai_routing_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Политика маршрутизации по умолчанию',
  preferred_provider_id TEXT REFERENCES api_providers(id) ON DELETE SET NULL,
  preferred_model_id TEXT REFERENCES ai_models(id) ON DELETE SET NULL,
  fallback_model_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  allow_paid_calls BOOLEAN NOT NULL DEFAULT FALSE,
  allow_mock_mode BOOLEAN NOT NULL DEFAULT TRUE,
  allow_unsafe_retry BOOLEAN NOT NULL DEFAULT FALSE,
  max_requests_per_hour INTEGER NOT NULL DEFAULT 30 CHECK (max_requests_per_hour BETWEEN 0 AND 10000),
  max_requests_per_day INTEGER NOT NULL DEFAULT 200 CHECK (max_requests_per_day BETWEEN 0 AND 100000),
  max_cost_usd_per_day NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (max_cost_usd_per_day >= 0),
  max_cost_usd_per_month NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (max_cost_usd_per_month >= 0),
  timeout_ms INTEGER NOT NULL DEFAULT 15000 CHECK (timeout_ms BETWEEN 500 AND 120000),
  max_fallbacks INTEGER NOT NULL DEFAULT 2 CHECK (max_fallbacks BETWEEN 0 AND 5),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_routing_policies_user
  ON ai_routing_policies (user_id);

-- 4. Safely extend existing ai_routing_audit table (from Migration 001)
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES ai_tasks(id) ON DELETE SET NULL;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS requested_capabilities JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS complexity TEXT NOT NULL DEFAULT 'simple';
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS attempt_order INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS fallback_reason TEXT;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS error_code TEXT;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS error_message TEXT;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS input_tokens INTEGER;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS output_tokens INTEGER;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0;
ALTER TABLE ai_routing_audit ADD COLUMN IF NOT EXISTS is_mock BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ai_routing_audit_outcome_v2') THEN
    ALTER TABLE ai_routing_audit DROP CONSTRAINT IF EXISTS ai_routing_audit_outcome_check;
    ALTER TABLE ai_routing_audit ADD CONSTRAINT chk_ai_routing_audit_outcome_v2
      CHECK (outcome IN ('success', 'error', 'cancelled', 'blocked'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_routing_audit_user_created
  ON ai_routing_audit (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_routing_audit_task
  ON ai_routing_audit (task_id)
  WHERE task_id IS NOT NULL;

-- 5. Token & Cost Usage Records (new table)
CREATE TABLE IF NOT EXISTS ai_usage_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  provider_id TEXT NOT NULL REFERENCES api_providers(id) ON DELETE RESTRICT,
  model_id TEXT NOT NULL REFERENCES ai_models(id) ON DELETE RESTRICT,
  task_id UUID REFERENCES ai_tasks(id) ON DELETE SET NULL,
  input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
  total_tokens INTEGER CHECK (total_tokens IS NULL OR total_tokens >= 0),
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  is_mock BOOLEAN NOT NULL DEFAULT TRUE,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'error', 'cancelled', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_records_user_created
  ON ai_usage_records (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_records_provider_created
  ON ai_usage_records (provider_id, created_at DESC);
