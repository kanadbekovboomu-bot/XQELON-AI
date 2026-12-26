-- =============================================================================
-- XQELON AI — Stage 4 Integration Fix (Migration 007)
-- Enables the internal deterministic coordinator row (`xqelon-core`) in
-- api_providers to match MemoryModelRouterRepository and architecture intent.
-- Does NOT modify or enable any paid external providers or external models.
-- =============================================================================

UPDATE api_providers
SET enabled = TRUE,
    health_status = 'ready_mock',
    updated_at = NOW()
WHERE id = 'xqelon-core'
  AND provider_kind = 'internal_core'
  AND enabled = FALSE;
