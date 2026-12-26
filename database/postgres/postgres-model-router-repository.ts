/**
 * Parameterized PostgreSQL implementation of ModelRouterRepository (Stage 4).
 * Reuses existing api_providers and ai_routing_audit tables and manages
 * ai_models, ai_routing_policies, and ai_usage_records safely.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  ModelCapability,
  ModelConfigDTO,
  ProviderConfigDTO,
  RouterOutcome,
  RoutingAuditEntryDTO,
  RoutingPolicyDTO,
  UsageSummaryDTO,
} from '../../shared/model-router-types.ts';
import { isRealEnvKeyPresent } from '../../ai-core/providers/registry.ts';
import type {
  ModelRouterRepository,
  RecordRoutingAuditInput,
  RecordUsageInput,
  UpdateProviderConfigInput,
  UpdateRoutingPolicyInput,
} from '../repositories/model-router-contracts.ts';

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function mapProvider(row: Record<string, unknown>, env: NodeJS.ProcessEnv): ProviderConfigDTO {
  const kind = String(row.provider_kind) as ProviderConfigDTO['providerKind'];
  const envKeyName = row.env_key_name ? String(row.env_key_name) : null;
  const enabled = Boolean(row.enabled);
  const isPaid = Boolean(row.is_paid ?? kind !== 'internal_core');
  const keyConfigured =
    kind === 'internal_core'
      ? true
      : Boolean(envKeyName && isRealEnvKeyPresent(env[envKeyName]));

  return {
    id: String(row.id),
    name: String(row.name),
    providerKind: kind,
    officialApiType: String(row.official_api_type),
    envKeyName,
    keyConfigured,
    enabled,
    isPaid,
    costTier: kind === 'internal_core' ? 'internal' : isPaid ? 'paid' : 'free',
    allowPaidCalls: Boolean(row.allow_paid_calls ?? false),
    priority: Number(row.priority ?? 100),
    maxRequestsPerDay: Number(row.max_requests_per_day ?? 100),
    maxCostUsdPerDay: Number(row.max_cost_usd_per_day ?? 0),
    timeoutMs: Number(row.timeout_ms ?? 15000),
    healthStatus:
      kind === 'internal_core'
        ? 'ready_mock'
        : !enabled
          ? 'disabled'
          : keyConfigured
            ? 'ready_mock'
            : 'awaiting_key',
    lastCheckedAt: row.last_checked_at ? toIso(row.last_checked_at) : null,
    notes: String(row.notes ?? ''),
    updatedAt: toIso(row.updated_at),
  };
}

function mapModel(row: Record<string, unknown>): ModelConfigDTO {
  return {
    id: String(row.id),
    providerId: String(row.provider_id),
    displayName: String(row.display_name),
    description: String(row.description ?? ''),
    capabilities: asArray<ModelCapability>(row.capabilities_json),
    capabilitiesVerified: Boolean(row.capabilities_verified),
    contextWindow: Number(row.context_window ?? 0),
    maxOutputTokens: Number(row.max_output_tokens ?? 0),
    supportsStreaming: Boolean(row.supports_streaming),
    isPaid: Boolean(row.is_paid),
    inputCostPer1kUsd: Number(row.input_cost_per_1k_usd ?? 0),
    outputCostPer1kUsd: Number(row.output_cost_per_1k_usd ?? 0),
    enabled: Boolean(row.enabled),
    priority: Number(row.priority ?? 100),
    sourceNote: String(row.source_note ?? ''),
    updatedAt: toIso(row.updated_at),
  };
}

function mapPolicy(row: Record<string, unknown>): RoutingPolicyDTO {
  return {
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : null,
    name: String(row.name ?? 'Политика маршрутизации пользователя'),
    preferredProviderId: row.preferred_provider_id ? String(row.preferred_provider_id) : null,
    preferredModelId: row.preferred_model_id ? String(row.preferred_model_id) : null,
    fallbackModelIds: asArray<string>(row.fallback_model_ids),
    allowPaidCalls: Boolean(row.allow_paid_calls ?? false),
    allowMockMode: Boolean(row.allow_mock_mode ?? true),
    allowUnsafeRetry: Boolean(row.allow_unsafe_retry ?? false),
    maxRequestsPerHour: Number(row.max_requests_per_hour ?? 30),
    maxRequestsPerDay: Number(row.max_requests_per_day ?? 200),
    maxCostUsdPerDay: Number(row.max_cost_usd_per_day ?? 0),
    maxCostUsdPerMonth: Number(row.max_cost_usd_per_month ?? 0),
    timeoutMs: Number(row.timeout_ms ?? 15000),
    maxFallbacks: Number(row.max_fallbacks ?? 2),
    updatedAt: toIso(row.updated_at),
  };
}

function mapAudit(row: Record<string, unknown>): RoutingAuditEntryDTO {
  return {
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : null,
    taskId: row.task_id ? String(row.task_id) : null,
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    strategy: String(row.strategy) as RoutingAuditEntryDTO['strategy'],
    selectedProviderId: String(row.selected_provider_id),
    selectedModelId: String(row.selected_model_id),
    requestedCapabilities: asArray<ModelCapability>(row.requested_capabilities),
    complexity: String(row.complexity ?? 'simple'),
    attemptOrder: Number(row.attempt_order ?? 1),
    fallbackUsed: Boolean(row.fallback_used),
    fallbackReason: row.fallback_reason ? String(row.fallback_reason) : null,
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    latencyMs: row.latency_ms === null || row.latency_ms === undefined ? null : Number(row.latency_ms),
    inputTokens: row.input_tokens === null || row.input_tokens === undefined ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null || row.output_tokens === undefined ? null : Number(row.output_tokens),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    isMock: Boolean(row.is_mock ?? true),
    outcome: String(row.outcome) as RouterOutcome,
    createdAt: toIso(row.created_at),
  };
}

export class PostgresModelRouterRepository implements ModelRouterRepository {
  constructor(private readonly pool: Pool) {}

  async listProviders(env: NodeJS.ProcessEnv = process.env): Promise<ProviderConfigDTO[]> {
    const res = await this.pool.query('SELECT * FROM api_providers ORDER BY priority ASC, id ASC');
    return res.rows.map((row) => mapProvider(row as Record<string, unknown>, env));
  }

  async updateProvider(
    id: string,
    patch: UpdateProviderConfigInput,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<ProviderConfigDTO | null> {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];

    if (patch.enabled !== undefined) {
      values.push(patch.enabled);
      sets.push(`enabled = $${values.length}`);
    }
    if (patch.allowPaidCalls !== undefined) {
      values.push(patch.allowPaidCalls);
      sets.push(`allow_paid_calls = $${values.length}`);
    }
    if (patch.priority !== undefined) {
      values.push(patch.priority);
      sets.push(`priority = $${values.length}`);
    }
    if (patch.maxRequestsPerDay !== undefined) {
      values.push(patch.maxRequestsPerDay);
      sets.push(`max_requests_per_day = $${values.length}`);
    }
    if (patch.maxCostUsdPerDay !== undefined) {
      values.push(patch.maxCostUsdPerDay);
      sets.push(`max_cost_usd_per_day = $${values.length}`);
    }
    if (patch.timeoutMs !== undefined) {
      values.push(patch.timeoutMs);
      sets.push(`timeout_ms = $${values.length}`);
    }
    if (patch.notes !== undefined) {
      values.push(patch.notes);
      sets.push(`notes = $${values.length}`);
    }

    values.push(id);
    const res = await this.pool.query(
      `UPDATE api_providers SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    if (res.rowCount === 0) return null;
    return mapProvider(res.rows[0] as Record<string, unknown>, env);
  }

  async listModels(): Promise<ModelConfigDTO[]> {
    const res = await this.pool.query('SELECT * FROM ai_models ORDER BY priority ASC, id ASC');
    return res.rows.map((row) => mapModel(row as Record<string, unknown>));
  }

  async getUserPolicy(userId: string): Promise<RoutingPolicyDTO> {
    const res = await this.pool.query(
      'SELECT * FROM ai_routing_policies WHERE user_id = $1',
      [userId],
    );
    if (res.rowCount && res.rowCount > 0) {
      return mapPolicy(res.rows[0] as Record<string, unknown>);
    }

    const inserted = await this.pool.query(
      `INSERT INTO ai_routing_policies (
         id, user_id, name, fallback_model_ids, allow_paid_calls, allow_mock_mode,
         allow_unsafe_retry, max_requests_per_hour, max_requests_per_day,
         max_cost_usd_per_day, max_cost_usd_per_month, timeout_ms, max_fallbacks
       )
       VALUES ($1, $2, 'Политика маршрутизации пользователя', '["openai-responses-general","anthropic-messages-general"]'::jsonb,
               FALSE, TRUE, FALSE, 30, 200, 0, 0, 15000, 2)
       ON CONFLICT (user_id) DO UPDATE SET updated_at = ai_routing_policies.updated_at
       RETURNING *`,
      [randomUUID(), userId],
    );
    return mapPolicy(inserted.rows[0] as Record<string, unknown>);
  }

  async updateUserPolicy(
    userId: string,
    patch: UpdateRoutingPolicyInput,
  ): Promise<RoutingPolicyDTO> {
    await this.getUserPolicy(userId);

    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];

    if (patch.preferredProviderId !== undefined) {
      values.push(patch.preferredProviderId);
      sets.push(`preferred_provider_id = $${values.length}`);
    }
    if (patch.preferredModelId !== undefined) {
      values.push(patch.preferredModelId);
      sets.push(`preferred_model_id = $${values.length}`);
    }
    if (patch.fallbackModelIds !== undefined) {
      values.push(JSON.stringify(patch.fallbackModelIds));
      sets.push(`fallback_model_ids = $${values.length}::jsonb`);
    }
    if (patch.allowPaidCalls !== undefined) {
      values.push(patch.allowPaidCalls);
      sets.push(`allow_paid_calls = $${values.length}`);
    }
    if (patch.allowMockMode !== undefined) {
      values.push(patch.allowMockMode);
      sets.push(`allow_mock_mode = $${values.length}`);
    }
    if (patch.allowUnsafeRetry !== undefined) {
      values.push(patch.allowUnsafeRetry);
      sets.push(`allow_unsafe_retry = $${values.length}`);
    }
    if (patch.maxRequestsPerHour !== undefined) {
      values.push(patch.maxRequestsPerHour);
      sets.push(`max_requests_per_hour = $${values.length}`);
    }
    if (patch.maxRequestsPerDay !== undefined) {
      values.push(patch.maxRequestsPerDay);
      sets.push(`max_requests_per_day = $${values.length}`);
    }
    if (patch.maxCostUsdPerDay !== undefined) {
      values.push(patch.maxCostUsdPerDay);
      sets.push(`max_cost_usd_per_day = $${values.length}`);
    }
    if (patch.maxCostUsdPerMonth !== undefined) {
      values.push(patch.maxCostUsdPerMonth);
      sets.push(`max_cost_usd_per_month = $${values.length}`);
    }
    if (patch.timeoutMs !== undefined) {
      values.push(patch.timeoutMs);
      sets.push(`timeout_ms = $${values.length}`);
    }
    if (patch.maxFallbacks !== undefined) {
      values.push(patch.maxFallbacks);
      sets.push(`max_fallbacks = $${values.length}`);
    }

    values.push(userId);
    const res = await this.pool.query(
      `UPDATE ai_routing_policies SET ${sets.join(', ')} WHERE user_id = $${values.length} RETURNING *`,
      values,
    );
    return mapPolicy(res.rows[0] as Record<string, unknown>);
  }

  async recordAudit(entry: RecordRoutingAuditInput): Promise<RoutingAuditEntryDTO> {
    const res = await this.pool.query(
      `INSERT INTO ai_routing_audit (
         id, user_id, task_id, conversation_id, strategy,
         selected_provider_id, selected_model_id, requested_capabilities,
         complexity, attempt_order, fallback_used, fallback_reason,
         error_code, error_message, latency_ms, input_tokens, output_tokens,
         estimated_cost_usd, is_mock, outcome
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8::jsonb,
         $9, $10, $11, $12,
         $13, $14, $15, $16, $17,
         $18, $19, $20
       )
       RETURNING *`,
      [
        randomUUID(),
        entry.userId,
        entry.taskId ?? null,
        entry.conversationId ?? null,
        entry.strategy ?? (entry.fallbackUsed ? 'failover' : 'single'),
        entry.selectedProviderId,
        entry.selectedModelId,
        JSON.stringify(entry.requestedCapabilities),
        entry.complexity,
        entry.attemptOrder,
        entry.fallbackUsed,
        entry.fallbackReason ?? null,
        entry.errorCode ?? null,
        entry.errorMessage ?? null,
        entry.latencyMs ?? null,
        entry.inputTokens ?? null,
        entry.outputTokens ?? null,
        entry.estimatedCostUsd,
        entry.isMock,
        entry.outcome,
      ],
    );
    return mapAudit(res.rows[0] as Record<string, unknown>);
  }

  async listAudit(options: { userId?: string; limit?: number }): Promise<RoutingAuditEntryDTO[]> {
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    if (options.userId) {
      const res = await this.pool.query(
        'SELECT * FROM ai_routing_audit WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
        [options.userId, limit],
      );
      return res.rows.map((row) => mapAudit(row as Record<string, unknown>));
    }
    const res = await this.pool.query(
      'SELECT * FROM ai_routing_audit ORDER BY created_at DESC LIMIT $1',
      [limit],
    );
    return res.rows.map((row) => mapAudit(row as Record<string, unknown>));
  }

  async recordUsage(entry: RecordUsageInput): Promise<void> {
    const total =
      entry.inputTokens !== null || entry.outputTokens !== null
        ? (entry.inputTokens ?? 0) + (entry.outputTokens ?? 0)
        : null;
    await this.pool.query(
      `INSERT INTO ai_usage_records (
         id, user_id, provider_id, model_id, task_id,
         input_tokens, output_tokens, total_tokens,
         estimated_cost_usd, is_mock, outcome
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        randomUUID(),
        entry.userId,
        entry.providerId,
        entry.modelId,
        entry.taskId ?? null,
        entry.inputTokens,
        entry.outputTokens,
        total,
        entry.estimatedCostUsd,
        entry.isMock,
        entry.outcome,
      ],
    );
  }

  async getUsageSummary(options: { userId?: string }): Promise<UsageSummaryDTO> {
    const whereClause = options.userId ? 'WHERE user_id = $1' : '';
    const params = options.userId ? [options.userId] : [];
    const res = await this.pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '1 hour')::int AS requests_last_hour,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS requests_today,
         COALESCE(SUM(estimated_cost_usd) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours' AND is_mock = FALSE), 0)::float8 AS cost_today_usd,
         COALESCE(SUM(estimated_cost_usd) FILTER (WHERE created_at >= date_trunc('month', NOW()) AND is_mock = FALSE), 0)::float8 AS cost_month_usd,
         COALESCE(SUM(input_tokens), 0)::int AS total_input_tokens,
         COALESCE(SUM(output_tokens), 0)::int AS total_output_tokens,
         COUNT(*) FILTER (WHERE is_mock = TRUE)::int AS mock_requests_count,
         COUNT(*) FILTER (WHERE is_mock = FALSE)::int AS real_requests_count
       FROM ai_usage_records
       ${whereClause}`,
      params,
    );
    const row = (res.rows[0] ?? {}) as Record<string, unknown>;
    return {
      requestsLastHour: Number(row.requests_last_hour ?? 0),
      requestsToday: Number(row.requests_today ?? 0),
      costTodayUsd: Number(row.cost_today_usd ?? 0),
      costThisMonthUsd: Number(row.cost_month_usd ?? 0),
      totalInputTokens: Number(row.total_input_tokens ?? 0),
      totalOutputTokens: Number(row.total_output_tokens ?? 0),
      mockRequestsCount: Number(row.mock_requests_count ?? 0),
      realRequestsCount: Number(row.real_requests_count ?? 0),
    };
  }
}
