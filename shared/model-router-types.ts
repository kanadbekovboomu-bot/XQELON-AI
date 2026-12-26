/**
 * Shared Stage 4 domain types for XQELON AI Model Router.
 * Strictly separates provider architecture, verified capabilities, fallback rules,
 * cost/request controls, and honest mock-only execution flags.
 *
 * NOTE: Stage 5 (parallel multi-AI fan-out, comparison, synthesis) is NOT part of Stage 4.
 */

export type ModelCapability =
  | 'text'
  | 'coding'
  | 'analysis'
  | 'documents'
  | 'images'
  | 'video'
  | 'audio'
  | 'multimodal';

export type ProviderHealthStatus = 'unknown' | 'ready_mock' | 'awaiting_key' | 'disabled' | 'error';

export type ProviderCostTier = 'free' | 'paid' | 'internal';

export type RouterOutcome = 'success' | 'error' | 'cancelled' | 'blocked';

export interface ProviderConfigDTO {
  id: string;
  name: string;
  providerKind: 'internal_core' | 'external_official_api';
  officialApiType: string;
  envKeyName: string | null;
  keyConfigured: boolean;
  enabled: boolean;
  isPaid: boolean;
  costTier: ProviderCostTier;
  allowPaidCalls: boolean;
  priority: number;
  maxRequestsPerDay: number;
  maxCostUsdPerDay: number;
  timeoutMs: number;
  healthStatus: ProviderHealthStatus;
  lastCheckedAt: string | null;
  notes: string;
  updatedAt: string;
}

export interface ModelConfigDTO {
  id: string;
  providerId: string;
  displayName: string;
  description: string;
  capabilities: ModelCapability[];
  capabilitiesVerified: boolean;
  contextWindow: number;
  maxOutputTokens: number;
  supportsStreaming: boolean;
  isPaid: boolean;
  inputCostPer1kUsd: number;
  outputCostPer1kUsd: number;
  enabled: boolean;
  priority: number;
  sourceNote: string;
  updatedAt: string;
}

export interface RoutingPolicyDTO {
  id: string;
  userId: string | null;
  name: string;
  preferredProviderId: string | null;
  preferredModelId: string | null;
  fallbackModelIds: string[];
  allowPaidCalls: boolean;
  allowMockMode: boolean;
  allowUnsafeRetry: boolean;
  maxRequestsPerHour: number;
  maxRequestsPerDay: number;
  maxCostUsdPerDay: number;
  maxCostUsdPerMonth: number;
  timeoutMs: number;
  maxFallbacks: number;
  updatedAt: string;
}

export interface RoutingAuditEntryDTO {
  id: string;
  userId: string | null;
  taskId: string | null;
  conversationId: string | null;
  strategy: 'single' | 'failover' | 'parallel';
  selectedProviderId: string;
  selectedModelId: string;
  requestedCapabilities: ModelCapability[];
  complexity: string;
  attemptOrder: number;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number;
  isMock: boolean;
  outcome: RouterOutcome;
  createdAt: string;
}

export interface UsageRecordDTO {
  id: string;
  userId: string | null;
  providerId: string;
  modelId: string;
  taskId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimatedCostUsd: number;
  isMock: boolean;
  outcome: RouterOutcome;
  createdAt: string;
}

export interface UsageSummaryDTO {
  requestsLastHour: number;
  requestsToday: number;
  costTodayUsd: number;
  costThisMonthUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  mockRequestsCount: number;
  realRequestsCount: number;
}

export interface ModelRouterOverviewDTO {
  stage: number;
  liveExternalCallsEnabled: boolean;
  defaultAllowPaidCalls: boolean;
  defaultProviderEnabled: boolean;
  stageBoundaryNote: string;
  providers: ProviderConfigDTO[];
  models: ModelConfigDTO[];
  capabilityCatalog: Array<{
    id: ModelCapability;
    label: string;
    description: string;
  }>;
}

export interface RouteAttemptLog {
  providerId: string;
  modelId: string;
  attemptOrder: number;
  outcome: RouterOutcome;
  latencyMs: number;
  errorCode?: string;
  errorMessage?: string;
  fallbackReason?: string;
}

export interface SimulatedRouteResponseDTO {
  mode: 'mock_dry_run';
  realApiCalled: false;
  selectedProviderId: string;
  selectedModelId: string;
  selectedDisplayName: string;
  selectionReason: string;
  fallbackUsed: boolean;
  content: string;
  latencyMs: number;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  } | null;
  estimatedCostUsd: number;
  attempts: RouteAttemptLog[];
  warnings: string[];
}
