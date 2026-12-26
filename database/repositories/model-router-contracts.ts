/**
 * Repository contract for Stage 4 AI Model Router.
 * Manages providers, models, per-user routing policies, audit logs, and usage records.
 */

import type {
  ModelCapability,
  ModelConfigDTO,
  ProviderConfigDTO,
  RouterOutcome,
  RoutingAuditEntryDTO,
  RoutingPolicyDTO,
  UsageSummaryDTO,
} from '../../shared/model-router-types.ts';

export interface UpdateRoutingPolicyInput {
  preferredProviderId?: string | null;
  preferredModelId?: string | null;
  fallbackModelIds?: string[];
  allowPaidCalls?: boolean;
  allowMockMode?: boolean;
  allowUnsafeRetry?: boolean;
  maxRequestsPerHour?: number;
  maxRequestsPerDay?: number;
  maxCostUsdPerDay?: number;
  maxCostUsdPerMonth?: number;
  timeoutMs?: number;
  maxFallbacks?: number;
}

export interface UpdateProviderConfigInput {
  enabled?: boolean;
  allowPaidCalls?: boolean;
  priority?: number;
  maxRequestsPerDay?: number;
  maxCostUsdPerDay?: number;
  timeoutMs?: number;
  notes?: string;
}

export interface RecordRoutingAuditInput {
  userId: string | null;
  taskId?: string | null;
  conversationId?: string | null;
  strategy?: 'single' | 'failover' | 'parallel';
  selectedProviderId: string;
  selectedModelId: string;
  requestedCapabilities: ModelCapability[];
  complexity: string;
  attemptOrder: number;
  fallbackUsed: boolean;
  fallbackReason?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  latencyMs?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedCostUsd: number;
  isMock: boolean;
  outcome: RouterOutcome;
}

export interface RecordUsageInput {
  userId: string | null;
  providerId: string;
  modelId: string;
  taskId?: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number;
  isMock: boolean;
  outcome: RouterOutcome;
}

export interface ModelRouterRepository {
  listProviders(env?: NodeJS.ProcessEnv): Promise<ProviderConfigDTO[]>;
  updateProvider(id: string, patch: UpdateProviderConfigInput, env?: NodeJS.ProcessEnv): Promise<ProviderConfigDTO | null>;
  listModels(): Promise<ModelConfigDTO[]>;
  getUserPolicy(userId: string): Promise<RoutingPolicyDTO>;
  updateUserPolicy(userId: string, patch: UpdateRoutingPolicyInput): Promise<RoutingPolicyDTO>;
  recordAudit(entry: RecordRoutingAuditInput): Promise<RoutingAuditEntryDTO>;
  listAudit(options: { userId?: string; limit?: number }): Promise<RoutingAuditEntryDTO[]>;
  recordUsage(entry: RecordUsageInput): Promise<void>;
  getUsageSummary(options: { userId?: string }): Promise<UsageSummaryDTO>;
}
