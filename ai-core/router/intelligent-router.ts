/**
 * Stage 4 Intelligent Model Router (single-model + ordered fallback ONLY).
 *
 * NOTE:
 * - Parallel multi-AI fan-out, comparison, and synthesis belong to Stage 5 and are NOT implemented here.
 * - Real paid external API calls are disabled by default (allowPaidCalls=false, provider.enabled=false).
 * - Never logs or exposes API keys.
 */

import type {
  ModelCapability,
  ModelConfigDTO,
  ProviderConfigDTO,
  RouteAttemptLog,
  RoutingPolicyDTO,
  SimulatedRouteResponseDTO,
  UsageSummaryDTO,
} from '../../shared/model-router-types.ts';
import { supportsAllCapabilities } from '../providers/capabilities.ts';
import {
  ProviderAdapterError,
  type MockBehaviorConfig,
  type OfficialProviderAdapter,
} from '../providers/adapters/base-mock-adapter.ts';

export class RoutingError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly attempts: RouteAttemptLog[];

  constructor(code: string, message: string, statusCode = 502, attempts: RouteAttemptLog[] = []) {
    super(message);
    this.name = 'RoutingError';
    this.code = code;
    this.statusCode = statusCode;
    this.attempts = attempts;
  }
}

export interface RouteRequestInput {
  userId: string;
  taskId?: string | null;
  conversationId?: string | null;
  prompt: string;
  requiredCapabilities: ModelCapability[];
  complexity: 'simple' | 'moderate' | 'complex' | 'critical';
  isSafeToRetry?: boolean;
  preferredModelId?: string | null;
  forceMockMode?: boolean;
  signal?: AbortSignal;
  mockBehaviorsByModel?: Record<string, MockBehaviorConfig>;
}

export interface CandidateScore {
  model: ModelConfigDTO;
  provider: ProviderConfigDTO;
  score: number;
  reason: string;
}

export interface RoutingEvaluationContext {
  providers: ProviderConfigDTO[];
  models: ModelConfigDTO[];
  policy: RoutingPolicyDTO;
  usage: UsageSummaryDTO;
}

function estimatePromptCostUsd(prompt: string, model: ModelConfigDTO): number {
  if (!model.isPaid) return 0;
  const inputTokens = Math.max(4, Math.round(prompt.trim().split(/\s+/).filter(Boolean).length * 1.4));
  const estOutput = 120;
  return Number(
    (
      (inputTokens / 1000) * model.inputCostPer1kUsd +
      (estOutput / 1000) * model.outputCostPer1kUsd
    ).toFixed(6),
  );
}

export function selectCandidateChain(
  request: RouteRequestInput,
  ctx: RoutingEvaluationContext,
): { candidates: CandidateScore[]; warnings: string[]; rejectedReasons: string[] } {
  const providerById = new Map(ctx.providers.map((p) => [p.id, p]));
  const warnings: string[] = [];
  const rejectedReasons: string[] = [];
  const isMock = request.forceMockMode !== false && ctx.policy.allowMockMode;
  const allowPaid = ctx.policy.allowPaidCalls;

  if (!allowPaid) {
    warnings.push('Платные реальные вызовы отключены политикой безопасности (allowPaidCalls=false).');
  }

  const eligible: CandidateScore[] = [];

  for (const model of ctx.models) {
    const provider = providerById.get(model.providerId);
    if (!provider) {
      rejectedReasons.push(`${model.id}: провайдер ${model.providerId} не найден.`);
      continue;
    }

    // Strict capability compatibility check
    if (!supportsAllCapabilities(model.capabilities, request.requiredCapabilities)) {
      rejectedReasons.push(
        `${model.id}: не поддерживает требуемые возможности (${request.requiredCapabilities.join(', ')}).`,
      );
      continue;
    }

    // When NOT running mock dry-run, enforce provider.enabled + model.enabled + paid gate strictly
    if (!isMock) {
      if (!provider.enabled || !model.enabled) {
        rejectedReasons.push(`${model.id}: отключён в конфигурации (enabled=false).`);
        continue;
      }
      if (model.isPaid && (!allowPaid || !provider.allowPaidCalls)) {
        rejectedReasons.push(`${model.id}: платные вызовы запрещены (allowPaidCalls=false).`);
        continue;
      }
      if (provider.providerKind === 'external_official_api' && !provider.keyConfigured) {
        rejectedReasons.push(`${model.id}: отсутствует серверный ключ ${provider.envKeyName ?? ''}.`);
        continue;
      }
    }

    // Estimate cost check even in mock mode if paid policy is enabled with caps
    const estCost = estimatePromptCostUsd(request.prompt, model);
    if (
      !isMock &&
      model.isPaid &&
      ctx.policy.maxCostUsdPerDay > 0 &&
      ctx.usage.costTodayUsd + estCost > ctx.policy.maxCostUsdPerDay
    ) {
      rejectedReasons.push(`${model.id}: превышен дневной лимит расходов ($${ctx.policy.maxCostUsdPerDay}).`);
      continue;
    }

    // Deterministic weighted scoring
    let score = 100 - model.priority;
    const reasons: string[] = [];

    const preferredId = request.preferredModelId ?? ctx.policy.preferredModelId;
    if (preferredId && model.id === preferredId) {
      score += 60;
      reasons.push('выбрана пользователем');
    } else if (ctx.policy.preferredProviderId && provider.id === ctx.policy.preferredProviderId) {
      score += 25;
      reasons.push('предпочитаемый провайдер');
    }

    if (model.capabilitiesVerified) {
      score += 10;
      reasons.push('возможности подтверждены');
    }

    if (!model.isPaid) {
      score += allowPaid ? 5 : 40;
      reasons.push('бесплатный/внутренний');
    }

    if (request.complexity === 'complex' || request.complexity === 'critical') {
      if (model.contextWindow >= 128_000) score += 20;
      if (model.id.includes('pro')) score += 15;
      reasons.push('подходит для сложных задач');
    } else if (model.id.includes('flash') || !model.isPaid) {
      score += 12;
      reasons.push('оптимально для простых задач');
    }

    if (ctx.policy.fallbackModelIds.includes(model.id)) {
      score += 5;
    }

    eligible.push({
      model,
      provider,
      score,
      reason: reasons.join(', ') || 'совместимость по возможностям',
    });
  }

  eligible.sort((a, b) => b.score - a.score || a.model.priority - b.model.priority);

  // Move explicit fallback chain items right after primary while preserving uniqueness
  const primary = eligible[0];
  if (primary && ctx.policy.fallbackModelIds.length > 0) {
    const byModelId = new Map(eligible.map((item) => [item.model.id, item]));
    const ordered: CandidateScore[] = [primary];
    const seen = new Set([primary.model.id]);
    for (const fbId of ctx.policy.fallbackModelIds) {
      const match = byModelId.get(fbId);
      if (match && !seen.has(match.model.id)) {
        ordered.push(match);
        seen.add(match.model.id);
      }
    }
    for (const item of eligible) {
      if (!seen.has(item.model.id)) {
        ordered.push(item);
        seen.add(item.model.id);
      }
    }
    return { candidates: ordered, warnings, rejectedReasons };
  }

  return { candidates: eligible, warnings, rejectedReasons };
}

export class IntelligentModelRouter {
  private readonly adapters = new Map<string, OfficialProviderAdapter>();

  registerAdapter(adapter: OfficialProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  listAdapters(): OfficialProviderAdapter[] {
    return Array.from(this.adapters.values());
  }

  getAdapter(providerId: string): OfficialProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  async routeWithFallback(
    request: RouteRequestInput,
    ctx: RoutingEvaluationContext,
    hooks?: {
      onAttempt?: (attempt: RouteAttemptLog, meta: { isMock: boolean; inputTokens: number | null; outputTokens: number | null; costUsd: number }) => Promise<void>;
    },
  ): Promise<SimulatedRouteResponseDTO> {
    // 1. Enforce request rate limits
    if (ctx.policy.maxRequestsPerHour > 0 && ctx.usage.requestsLastHour >= ctx.policy.maxRequestsPerHour) {
      throw new RoutingError(
        'RATE_LIMIT_HOUR_EXCEEDED',
        `Превышен часовой лимит запросов (${ctx.policy.maxRequestsPerHour}/час).`,
        429,
      );
    }
    if (ctx.policy.maxRequestsPerDay > 0 && ctx.usage.requestsToday >= ctx.policy.maxRequestsPerDay) {
      throw new RoutingError(
        'RATE_LIMIT_DAY_EXCEEDED',
        `Превышен суточный лимит запросов (${ctx.policy.maxRequestsPerDay}/день).`,
        429,
      );
    }

    const isMock = request.forceMockMode !== false;
    if (!isMock) {
      throw new RoutingError(
        'LIVE_CALLS_DISABLED',
        'Реальные вызовы внешних ИИ-провайдеров отключены на этапе 4. Используйте mock-режим тестирования.',
        403,
      );
    }

    const { candidates, warnings, rejectedReasons } = selectCandidateChain(request, {
      ...ctx,
    });

    if (candidates.length === 0) {
      throw new RoutingError(
        'NO_COMPATIBLE_MODEL',
        `Нет совместимой модели для возможностей: ${request.requiredCapabilities.join(', ')}. ${rejectedReasons.slice(0, 2).join(' ')}`,
        422,
      );
    }

    const maxAttempts = Math.max(1, 1 + Math.min(5, ctx.policy.maxFallbacks));
    const chain = candidates.slice(0, maxAttempts);
    const isSafeToRetry = request.isSafeToRetry !== false;
    const attempts: RouteAttemptLog[] = [];
    let lastError: unknown;

    for (let i = 0; i < chain.length; i += 1) {
      const candidate = chain[i];
      const attemptOrder = i + 1;
      const fallbackReason =
        i > 0
          ? attempts[i - 1]?.errorMessage ?? `Резервный переход после ошибки ${attempts[i - 1]?.modelId}`
          : undefined;

      // Internal deterministic core coordinator (no external adapter needed)
      if (candidate.provider.id === 'xqelon-core') {
        const log: RouteAttemptLog = {
          providerId: candidate.provider.id,
          modelId: candidate.model.id,
          attemptOrder,
          outcome: 'success',
          latencyMs: 2,
          ...(fallbackReason ? { fallbackReason } : {}),
        };
        attempts.push(log);
        if (hooks?.onAttempt) {
          await hooks.onAttempt(log, { isMock: true, inputTokens: 0, outputTokens: 0, costUsd: 0 });
        }
        return {
          mode: 'mock_dry_run',
          realApiCalled: false,
          selectedProviderId: candidate.provider.id,
          selectedModelId: candidate.model.id,
          selectedDisplayName: candidate.model.displayName,
          selectionReason: candidate.reason,
          fallbackUsed: i > 0,
          content: `[INTERNAL CORE • ${candidate.model.displayName}] Запрос не требует внешней LLM или выбран бесплатный внутренний координатор.`,
          latencyMs: 2,
          tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
          estimatedCostUsd: 0,
          attempts,
          warnings,
        };
      }

      const adapter = this.adapters.get(candidate.provider.id);
      if (!adapter) {
        const errLog: RouteAttemptLog = {
          providerId: candidate.provider.id,
          modelId: candidate.model.id,
          attemptOrder,
          outcome: 'error',
          latencyMs: 0,
          errorCode: 'ADAPTER_MISSING',
          errorMessage: `Адаптер провайдера ${candidate.provider.id} не зарегистрирован.`,
          ...(fallbackReason ? { fallbackReason } : {}),
        };
        attempts.push(errLog);
        if (hooks?.onAttempt) {
          await hooks.onAttempt(errLog, { isMock: true, inputTokens: null, outputTokens: null, costUsd: 0 });
        }
        lastError = new RoutingError('ADAPTER_MISSING', errLog.errorMessage!, 502, attempts);
        if (!isSafeToRetry && !ctx.policy.allowUnsafeRetry) break;
        continue;
      }

      try {
        const response = await adapter.generateExtended({
          conversationId: request.conversationId ?? 'router-dry-run',
          modelId: candidate.model.id,
          messages: [{ role: 'user', content: request.prompt }],
          timeoutMs: Math.min(ctx.policy.timeoutMs, candidate.provider.timeoutMs),
          signal: request.signal,
          mockOnly: true,
          mockBehavior: request.mockBehaviorsByModel?.[candidate.model.id],
        });

        const okLog: RouteAttemptLog = {
          providerId: candidate.provider.id,
          modelId: candidate.model.id,
          attemptOrder,
          outcome: 'success',
          latencyMs: response.latencyMs,
          ...(fallbackReason ? { fallbackReason } : {}),
        };
        attempts.push(okLog);
        if (hooks?.onAttempt) {
          await hooks.onAttempt(okLog, {
            isMock: response.isMock,
            inputTokens: response.tokenUsage?.inputTokens ?? null,
            outputTokens: response.tokenUsage?.outputTokens ?? null,
            costUsd: response.estimatedCostUsd,
          });
        }

        if (i > 0) {
          warnings.push(`Сработало резервное переключение (fallback) на ${candidate.model.displayName}.`);
        }

        return {
          mode: 'mock_dry_run',
          realApiCalled: false,
          selectedProviderId: response.providerId,
          selectedModelId: response.modelId,
          selectedDisplayName: candidate.model.displayName,
          selectionReason: candidate.reason,
          fallbackUsed: i > 0,
          content: response.content,
          latencyMs: response.latencyMs,
          tokenUsage: response.tokenUsage,
          estimatedCostUsd: response.estimatedCostUsd,
          attempts,
          warnings,
        };
      } catch (error) {
        const isAdapterErr = error instanceof ProviderAdapterError;
        const code = isAdapterErr ? error.code : 'PROVIDER_ERROR';
        const message = error instanceof Error ? error.message : String(error);
        const isCancelled = code === 'REQUEST_CANCELLED';
        const errLog: RouteAttemptLog = {
          providerId: candidate.provider.id,
          modelId: candidate.model.id,
          attemptOrder,
          outcome: isCancelled ? 'cancelled' : 'error',
          latencyMs: 0,
          errorCode: code,
          errorMessage: message,
          ...(fallbackReason ? { fallbackReason } : {}),
        };
        attempts.push(errLog);
        if (hooks?.onAttempt) {
          await hooks.onAttempt(errLog, { isMock: true, inputTokens: null, outputTokens: null, costUsd: 0 });
        }
        lastError = error;

        if (isCancelled) {
          throw new RoutingError('REQUEST_CANCELLED', message, 499, attempts);
        }
        // Protect against unsafe duplicate execution of non-idempotent requests
        if (!isSafeToRetry && !ctx.policy.allowUnsafeRetry) {
          warnings.push('Повторная попытка через fallback заблокирована: операция помечена как небезопасная для повтора.');
          break;
        }
      }
    }

    const finalMessage =
      lastError instanceof Error ? lastError.message : 'Все доступные модели завершились ошибкой.';
    throw new RoutingError('ALL_MODELS_FAILED', finalMessage, 502, attempts);
  }
}
