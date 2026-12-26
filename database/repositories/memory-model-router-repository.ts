/**
 * In-memory implementation of ModelRouterRepository for unit/API tests
 * and local non-PostgreSQL development mode.
 * Mirrors the exact seeded defaults from Migration 006 (enabled=false, allowPaidCalls=false).
 */

import { randomUUID } from 'node:crypto';
import type {
  ModelConfigDTO,
  ProviderConfigDTO,
  RoutingAuditEntryDTO,
  RoutingPolicyDTO,
  UsageRecordDTO,
  UsageSummaryDTO,
} from '../../shared/model-router-types.ts';
import { isRealEnvKeyPresent } from '../../ai-core/providers/registry.ts';
import type {
  ModelRouterRepository,
  RecordRoutingAuditInput,
  RecordUsageInput,
  UpdateProviderConfigInput,
  UpdateRoutingPolicyInput,
} from './model-router-contracts.ts';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createInitialProviders(): ProviderConfigDTO[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'xqelon-core',
      name: 'XQELON AI Core',
      providerKind: 'internal_core',
      officialApiType: 'Internal Coordinator (Stage 3)',
      envKeyName: null,
      keyConfigured: true,
      enabled: true,
      isPaid: false,
      costTier: 'internal',
      allowPaidCalls: false,
      priority: 1,
      maxRequestsPerDay: 10_000,
      maxCostUsdPerDay: 0,
      timeoutMs: 10_000,
      healthStatus: 'ready_mock',
      lastCheckedAt: null,
      notes: 'Внутреннее детерминированное ядро XQELON AI (не обученная LLM).',
      updatedAt: now,
    },
    {
      id: 'google-gemini',
      name: 'Google Gemini API',
      providerKind: 'external_official_api',
      officialApiType: '@google/genai',
      envKeyName: 'GEMINI_API_KEY',
      keyConfigured: false,
      enabled: false,
      isPaid: true,
      costTier: 'paid',
      allowPaidCalls: false,
      priority: 10,
      maxRequestsPerDay: 100,
      maxCostUsdPerDay: 0,
      timeoutMs: 15_000,
      healthStatus: 'disabled',
      lastCheckedAt: null,
      notes: 'Официальный адаптер (mock-режим). По умолчанию отключён.',
      updatedAt: now,
    },
    {
      id: 'openai',
      name: 'OpenAI Responses API',
      providerKind: 'external_official_api',
      officialApiType: 'Official SDK / Responses API',
      envKeyName: 'OPENAI_API_KEY',
      keyConfigured: false,
      enabled: false,
      isPaid: true,
      costTier: 'paid',
      allowPaidCalls: false,
      priority: 20,
      maxRequestsPerDay: 100,
      maxCostUsdPerDay: 0,
      timeoutMs: 15_000,
      healthStatus: 'disabled',
      lastCheckedAt: null,
      notes: 'Официальный адаптер (mock-режим). По умолчанию отключён.',
      updatedAt: now,
    },
    {
      id: 'anthropic',
      name: 'Anthropic Messages API',
      providerKind: 'external_official_api',
      officialApiType: 'Official SDK / Messages API',
      envKeyName: 'ANTHROPIC_API_KEY',
      keyConfigured: false,
      enabled: false,
      isPaid: true,
      costTier: 'paid',
      allowPaidCalls: false,
      priority: 30,
      maxRequestsPerDay: 100,
      maxCostUsdPerDay: 0,
      timeoutMs: 15_000,
      healthStatus: 'disabled',
      lastCheckedAt: null,
      notes: 'Официальный адаптер (mock-режим). По умолчанию отключён.',
      updatedAt: now,
    },
    {
      id: 'custom-official-api',
      name: 'Другие официальные API',
      providerKind: 'external_official_api',
      officialApiType: 'Model-Independent Official REST Adapter',
      envKeyName: 'CUSTOM_AI_API_KEY',
      keyConfigured: false,
      enabled: false,
      isPaid: true,
      costTier: 'paid',
      allowPaidCalls: false,
      priority: 40,
      maxRequestsPerDay: 100,
      maxCostUsdPerDay: 0,
      timeoutMs: 15_000,
      healthStatus: 'disabled',
      lastCheckedAt: null,
      notes: 'Расширяемый шаблон адаптера для будущих провайдеров.',
      updatedAt: now,
    },
  ];
}

function createInitialModels(): ModelConfigDTO[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'xqelon-core-coordinator-v1',
      providerId: 'xqelon-core',
      displayName: 'XQELON Core Coordinator (без LLM)',
      description: 'Локальный детерминированный координатор.',
      capabilities: ['text', 'analysis'],
      capabilitiesVerified: true,
      contextWindow: 32_000,
      maxOutputTokens: 4_096,
      supportsStreaming: false,
      isPaid: false,
      inputCostPer1kUsd: 0,
      outputCostPer1kUsd: 0,
      enabled: true,
      priority: 1,
      sourceNote: 'Встроенный модуль этапа 3.',
      updatedAt: now,
    },
    {
      id: 'gemini-2.5-flash',
      providerId: 'google-gemini',
      displayName: 'Gemini 2.5 Flash (адаптер)',
      description: 'Официальный контракт @google/genai (mock-режим).',
      capabilities: ['text', 'coding', 'analysis', 'documents', 'images', 'audio', 'video', 'multimodal'],
      capabilitiesVerified: false,
      contextWindow: 1_048_576,
      maxOutputTokens: 65_536,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.0003,
      outputCostPer1kUsd: 0.0025,
      enabled: false,
      priority: 10,
      sourceNote: 'Google Gemini API — реальные вызовы отключены.',
      updatedAt: now,
    },
    {
      id: 'gemini-2.5-pro',
      providerId: 'google-gemini',
      displayName: 'Gemini 2.5 Pro (адаптер)',
      description: 'Сложные рассуждения, код и большие документы (mock-режим).',
      capabilities: ['text', 'coding', 'analysis', 'documents', 'images', 'audio', 'video', 'multimodal'],
      capabilitiesVerified: false,
      contextWindow: 1_048_576,
      maxOutputTokens: 65_536,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.00125,
      outputCostPer1kUsd: 0.01,
      enabled: false,
      priority: 15,
      sourceNote: 'Google Gemini API — реальные вызовы отключены.',
      updatedAt: now,
    },
    {
      id: 'openai-responses-general',
      providerId: 'openai',
      displayName: 'OpenAI Responses Model (адаптер)',
      description: 'Официальный контракт OpenAI Responses API (mock-режим).',
      capabilities: ['text', 'coding', 'analysis', 'documents', 'images', 'multimodal'],
      capabilitiesVerified: false,
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.0025,
      outputCostPer1kUsd: 0.01,
      enabled: false,
      priority: 20,
      sourceNote: 'OpenAI Responses API — реальные вызовы отключены.',
      updatedAt: now,
    },
    {
      id: 'anthropic-messages-general',
      providerId: 'anthropic',
      displayName: 'Anthropic Messages Model (адаптер)',
      description: 'Официальный контракт Anthropic Messages API (mock-режим).',
      capabilities: ['text', 'coding', 'analysis', 'documents', 'images'],
      capabilitiesVerified: false,
      contextWindow: 200_000,
      maxOutputTokens: 8_192,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.003,
      outputCostPer1kUsd: 0.015,
      enabled: false,
      priority: 30,
      sourceNote: 'Anthropic Messages API — реальные вызовы отключены.',
      updatedAt: now,
    },
    {
      id: 'custom-official-text',
      providerId: 'custom-official-api',
      displayName: 'Custom Official API Model (шаблон)',
      description: 'Шаблон для будущих официальных провайдеров.',
      capabilities: ['text', 'analysis'],
      capabilitiesVerified: false,
      contextWindow: 32_000,
      maxOutputTokens: 4_096,
      supportsStreaming: false,
      isPaid: true,
      inputCostPer1kUsd: 0,
      outputCostPer1kUsd: 0,
      enabled: false,
      priority: 90,
      sourceNote: 'Ограниченные возможности до подтверждения.',
      updatedAt: now,
    },
  ];
}

export class MemoryModelRouterRepository implements ModelRouterRepository {
  private providers = createInitialProviders();
  private models = createInitialModels();
  private policies = new Map<string, RoutingPolicyDTO>();
  private audit: RoutingAuditEntryDTO[] = [];
  private usage: UsageRecordDTO[] = [];

  private hydrateProvider(provider: ProviderConfigDTO, env: NodeJS.ProcessEnv): ProviderConfigDTO {
    const keyConfigured =
      provider.providerKind === 'internal_core'
        ? true
        : Boolean(provider.envKeyName && isRealEnvKeyPresent(env[provider.envKeyName]));
    return {
      ...clone(provider),
      keyConfigured,
      healthStatus:
        provider.providerKind === 'internal_core'
          ? 'ready_mock'
          : !provider.enabled
            ? 'disabled'
            : keyConfigured
              ? 'ready_mock'
              : 'awaiting_key',
    };
  }

  async listProviders(env: NodeJS.ProcessEnv = process.env): Promise<ProviderConfigDTO[]> {
    return this.providers
      .map((p) => this.hydrateProvider(p, env))
      .sort((a, b) => a.priority - b.priority);
  }

  async updateProvider(
    id: string,
    patch: UpdateProviderConfigInput,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<ProviderConfigDTO | null> {
    const target = this.providers.find((p) => p.id === id);
    if (!target) return null;
    if (patch.enabled !== undefined) target.enabled = patch.enabled;
    if (patch.allowPaidCalls !== undefined) target.allowPaidCalls = patch.allowPaidCalls;
    if (patch.priority !== undefined) target.priority = patch.priority;
    if (patch.maxRequestsPerDay !== undefined) target.maxRequestsPerDay = patch.maxRequestsPerDay;
    if (patch.maxCostUsdPerDay !== undefined) target.maxCostUsdPerDay = patch.maxCostUsdPerDay;
    if (patch.timeoutMs !== undefined) target.timeoutMs = patch.timeoutMs;
    if (patch.notes !== undefined) target.notes = patch.notes;
    target.updatedAt = new Date().toISOString();
    return this.hydrateProvider(target, env);
  }

  async listModels(): Promise<ModelConfigDTO[]> {
    return this.models.map(clone).sort((a, b) => a.priority - b.priority);
  }

  async getUserPolicy(userId: string): Promise<RoutingPolicyDTO> {
    let policy = this.policies.get(userId);
    if (!policy) {
      policy = {
        id: randomUUID(),
        userId,
        name: 'Политика маршрутизации пользователя',
        preferredProviderId: null,
        preferredModelId: null,
        fallbackModelIds: ['openai-responses-general', 'anthropic-messages-general'],
        allowPaidCalls: false,
        allowMockMode: true,
        allowUnsafeRetry: false,
        maxRequestsPerHour: 30,
        maxRequestsPerDay: 200,
        maxCostUsdPerDay: 0,
        maxCostUsdPerMonth: 0,
        timeoutMs: 15_000,
        maxFallbacks: 2,
        updatedAt: new Date().toISOString(),
      };
      this.policies.set(userId, policy);
    }
    return clone(policy);
  }

  async updateUserPolicy(
    userId: string,
    patch: UpdateRoutingPolicyInput,
  ): Promise<RoutingPolicyDTO> {
    const existing = await this.getUserPolicy(userId);
    const updated: RoutingPolicyDTO = {
      ...existing,
      ...(patch.preferredProviderId !== undefined ? { preferredProviderId: patch.preferredProviderId } : {}),
      ...(patch.preferredModelId !== undefined ? { preferredModelId: patch.preferredModelId } : {}),
      ...(patch.fallbackModelIds !== undefined ? { fallbackModelIds: [...patch.fallbackModelIds] } : {}),
      ...(patch.allowPaidCalls !== undefined ? { allowPaidCalls: patch.allowPaidCalls } : {}),
      ...(patch.allowMockMode !== undefined ? { allowMockMode: patch.allowMockMode } : {}),
      ...(patch.allowUnsafeRetry !== undefined ? { allowUnsafeRetry: patch.allowUnsafeRetry } : {}),
      ...(patch.maxRequestsPerHour !== undefined ? { maxRequestsPerHour: patch.maxRequestsPerHour } : {}),
      ...(patch.maxRequestsPerDay !== undefined ? { maxRequestsPerDay: patch.maxRequestsPerDay } : {}),
      ...(patch.maxCostUsdPerDay !== undefined ? { maxCostUsdPerDay: patch.maxCostUsdPerDay } : {}),
      ...(patch.maxCostUsdPerMonth !== undefined ? { maxCostUsdPerMonth: patch.maxCostUsdPerMonth } : {}),
      ...(patch.timeoutMs !== undefined ? { timeoutMs: patch.timeoutMs } : {}),
      ...(patch.maxFallbacks !== undefined ? { maxFallbacks: patch.maxFallbacks } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.policies.set(userId, updated);
    return clone(updated);
  }

  async recordAudit(entry: RecordRoutingAuditInput): Promise<RoutingAuditEntryDTO> {
    const record: RoutingAuditEntryDTO = {
      id: randomUUID(),
      userId: entry.userId,
      taskId: entry.taskId ?? null,
      conversationId: entry.conversationId ?? null,
      strategy: entry.strategy ?? (entry.fallbackUsed ? 'failover' : 'single'),
      selectedProviderId: entry.selectedProviderId,
      selectedModelId: entry.selectedModelId,
      requestedCapabilities: [...entry.requestedCapabilities],
      complexity: entry.complexity,
      attemptOrder: entry.attemptOrder,
      fallbackUsed: entry.fallbackUsed,
      fallbackReason: entry.fallbackReason ?? null,
      errorCode: entry.errorCode ?? null,
      errorMessage: entry.errorMessage ?? null,
      latencyMs: entry.latencyMs ?? null,
      inputTokens: entry.inputTokens ?? null,
      outputTokens: entry.outputTokens ?? null,
      estimatedCostUsd: entry.estimatedCostUsd,
      isMock: entry.isMock,
      outcome: entry.outcome,
      createdAt: new Date().toISOString(),
    };
    this.audit.unshift(record);
    return clone(record);
  }

  async listAudit(options: { userId?: string; limit?: number }): Promise<RoutingAuditEntryDTO[]> {
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    return this.audit
      .filter((a) => (!options.userId ? true : a.userId === options.userId))
      .slice(0, limit)
      .map(clone);
  }

  async recordUsage(entry: RecordUsageInput): Promise<void> {
    const total =
      entry.inputTokens !== null || entry.outputTokens !== null
        ? (entry.inputTokens ?? 0) + (entry.outputTokens ?? 0)
        : null;
    this.usage.unshift({
      id: randomUUID(),
      userId: entry.userId,
      providerId: entry.providerId,
      modelId: entry.modelId,
      taskId: entry.taskId ?? null,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      totalTokens: total,
      estimatedCostUsd: entry.estimatedCostUsd,
      isMock: entry.isMock,
      outcome: entry.outcome,
      createdAt: new Date().toISOString(),
    });
  }

  async getUsageSummary(options: { userId?: string }): Promise<UsageSummaryDTO> {
    const now = Date.now();
    const hourAgo = now - 60 * 60 * 1000;
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const rows = this.usage.filter((u) => (!options.userId ? true : u.userId === options.userId));
    let requestsLastHour = 0;
    let requestsToday = 0;
    let costTodayUsd = 0;
    let costThisMonthUsd = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let mockRequestsCount = 0;
    let realRequestsCount = 0;

    for (const row of rows) {
      const ts = new Date(row.createdAt).getTime();
      if (ts >= hourAgo) requestsLastHour += 1;
      if (ts >= dayAgo) {
        requestsToday += 1;
        if (!row.isMock) costTodayUsd += row.estimatedCostUsd;
      }
      if (ts >= monthStart.getTime() && !row.isMock) {
        costThisMonthUsd += row.estimatedCostUsd;
      }
      totalInputTokens += row.inputTokens ?? 0;
      totalOutputTokens += row.outputTokens ?? 0;
      if (row.isMock) mockRequestsCount += 1;
      else realRequestsCount += 1;
    }

    return {
      requestsLastHour,
      requestsToday,
      costTodayUsd: Number(costTodayUsd.toFixed(6)),
      costThisMonthUsd: Number(costThisMonthUsd.toFixed(6)),
      totalInputTokens,
      totalOutputTokens,
      mockRequestsCount,
      realRequestsCount,
    };
  }
}
