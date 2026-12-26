/**
 * Unified Official Provider Adapter base & error taxonomy for Stage 4.
 *
 * CRITICAL:
 * - Real network / paid API calls are disabled by default (mock-only transport).
 * - Never exposes API keys or secrets in error messages, logs, or responses.
 * - Supports AbortSignal cancellation, per-request timeout, and health checks.
 */

import type { ModelCapability } from '../../../shared/model-router-types.ts';
import type { AIProviderAdapter, ModelDescriptor, ProviderRequest, ProviderResponse } from '../contracts.ts';
import { isRealEnvKeyPresent } from '../registry.ts';
import { redactSecretValues } from '../../../database/postgres/pool.ts';

export class ProviderAdapterError extends Error {
  readonly code: string;
  readonly providerId: string;
  readonly retryable: boolean;
  readonly statusCode: number;

  constructor(params: {
    code: string;
    providerId: string;
    message: string;
    retryable: boolean;
    statusCode?: number;
  }) {
    super(redactSecretValues(params.message, [process.env.GEMINI_API_KEY, process.env.OPENAI_API_KEY, process.env.ANTHROPIC_API_KEY, process.env.CUSTOM_AI_API_KEY]));
    this.name = 'ProviderAdapterError';
    this.code = params.code;
    this.providerId = params.providerId;
    this.retryable = params.retryable;
    this.statusCode = params.statusCode ?? 502;
  }
}

export interface ExtendedModelDescriptor extends ModelDescriptor {
  description: string;
  extendedCapabilities: ModelCapability[];
  capabilitiesVerified: boolean;
  maxOutputTokens: number;
  isPaid: boolean;
  inputCostPer1kUsd: number;
  outputCostPer1kUsd: number;
}

export interface MockBehaviorConfig {
  mode: 'ok' | 'timeout' | 'error' | 'unavailable' | 'rate_limit';
  delayMs?: number;
  errorMessage?: string;
}

export interface ExtendedProviderRequest extends ProviderRequest {
  timeoutMs?: number;
  signal?: AbortSignal;
  mockOnly?: boolean;
  mockBehavior?: MockBehaviorConfig;
}

export interface ExtendedProviderResponse extends ProviderResponse {
  isMock: boolean;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  } | null;
  estimatedCostUsd: number;
}

export interface ProviderHealthCheckResult {
  providerId: string;
  available: boolean;
  configured: boolean;
  status: 'ready_mock' | 'awaiting_key' | 'disabled' | 'error';
  message: string;
}

export interface OfficialProviderAdapter extends AIProviderAdapter {
  readonly isPaid: boolean;
  listExtendedModels(): ExtendedModelDescriptor[];
  checkHealth(env?: NodeJS.ProcessEnv): Promise<ProviderHealthCheckResult>;
  generateExtended(request: ExtendedProviderRequest): Promise<ExtendedProviderResponse>;
}

function estimateTokens(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(4, Math.round(words * 1.4));
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('ABORTED'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(new Error('ABORTED'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export abstract class BaseMockOfficialAdapter implements OfficialProviderAdapter {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly officialApiType: string;
  abstract readonly envKeyName: string;
  abstract readonly isPaid: boolean;

  protected abstract readonly catalog: ReadonlyArray<ExtendedModelDescriptor>;

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return isRealEnvKeyPresent(env[this.envKeyName]);
  }

  listModels(): ModelDescriptor[] {
    return this.catalog.map((m) => ({
      id: m.id,
      providerId: m.providerId,
      displayName: m.displayName,
      capabilities: [...m.capabilities],
      contextWindow: m.contextWindow,
      supportsStreaming: m.supportsStreaming,
    }));
  }

  listExtendedModels(): ExtendedModelDescriptor[] {
    return this.catalog.map((m) => ({
      ...m,
      capabilities: [...m.capabilities],
      extendedCapabilities: [...m.extendedCapabilities],
    }));
  }

  async checkHealth(env: NodeJS.ProcessEnv = process.env): Promise<ProviderHealthCheckResult> {
    const configured = this.isConfigured(env);
    return {
      providerId: this.id,
      available: true, // mock adapter ready for offline routing tests
      configured,
      status: configured ? 'ready_mock' : 'awaiting_key',
      message: configured
        ? 'Серверный ключ обнаружен. В этапе 4 адаптер работает исключительно в mock-режиме (реальные вызовы отключены).'
        : `Переменная окружения ${this.envKeyName} не задана. Доступен только mock-режим тестирования.`,
    };
  }

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    const res = await this.generateExtended({ ...request, mockOnly: true });
    return {
      providerId: res.providerId,
      modelId: res.modelId,
      content: res.content,
      latencyMs: res.latencyMs,
    };
  }

  async generateExtended(request: ExtendedProviderRequest): Promise<ExtendedProviderResponse> {
    if (request.mockOnly === false) {
      throw new ProviderAdapterError({
        code: 'LIVE_CALLS_DISABLED',
        providerId: this.id,
        message: 'Реальные внешние API-вызовы отключены на этапе 4 (allowPaidCalls=false / mock-only).',
        retryable: false,
        statusCode: 403,
      });
    }

    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? 15_000;
    const behavior = request.mockBehavior ?? { mode: 'ok', delayMs: 12 };

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(new Error('TIMEOUT')), timeoutMs);
    const forwardAbort = () => controller.abort(new Error('ABORTED'));
    if (request.signal) {
      if (request.signal.aborted) {
        clearTimeout(timeoutTimer);
        throw new ProviderAdapterError({
          code: 'REQUEST_CANCELLED',
          providerId: this.id,
          message: 'Запрос к провайдеру отменён пользователем.',
          retryable: false,
          statusCode: 499,
        });
      }
      request.signal.addEventListener('abort', forwardAbort, { once: true });
    }

    try {
      const waitMs = behavior.mode === 'timeout' ? Math.max(timeoutMs + 50, behavior.delayMs ?? 100) : (behavior.delayMs ?? 10);
      await waitWithAbort(waitMs, controller.signal);

      if (behavior.mode === 'unavailable') {
        throw new ProviderAdapterError({
          code: 'PROVIDER_UNAVAILABLE',
          providerId: this.id,
          message: behavior.errorMessage ?? `Провайдер ${this.name} временно недоступен (mock).`,
          retryable: true,
          statusCode: 503,
        });
      }
      if (behavior.mode === 'rate_limit') {
        throw new ProviderAdapterError({
          code: 'RATE_LIMITED',
          providerId: this.id,
          message: behavior.errorMessage ?? `Превышен лимит запросов у ${this.name} (mock).`,
          retryable: true,
          statusCode: 429,
        });
      }
      if (behavior.mode === 'error') {
        throw new ProviderAdapterError({
          code: 'PROVIDER_ERROR',
          providerId: this.id,
          message: behavior.errorMessage ?? `Внутренняя ошибка адаптера ${this.name} (mock).`,
          retryable: true,
          statusCode: 502,
        });
      }

      const model = this.catalog.find((m) => m.id === request.modelId) ?? this.catalog[0];
      const combinedPrompt = request.messages.map((m) => m.content).join(' ');
      const inputTokens = estimateTokens(combinedPrompt);
      const outputTokens = 28;
      const estimatedCostUsd =
        model && model.isPaid
          ? Number(
              (
                (inputTokens / 1000) * model.inputCostPer1kUsd +
                (outputTokens / 1000) * model.outputCostPer1kUsd
              ).toFixed(6),
            )
          : 0;

      return {
        providerId: this.id,
        modelId: request.modelId,
        content: `[MOCK • ${this.name} • ${request.modelId}] Контракт официального API (${this.officialApiType}) успешно проверен без реального сетевого или платного вызова.`,
        latencyMs: Math.max(1, Date.now() - startedAt),
        isMock: true,
        tokenUsage: {
          inputTokens,
          outputTokens,
          totalTokens: inputTokens + outputTokens,
        },
        estimatedCostUsd,
      };
    } catch (error) {
      if (error instanceof ProviderAdapterError) throw error;
      const reason = String(controller.signal.reason ?? '');
      if (reason.includes('TIMEOUT') || (error instanceof Error && error.message === 'TIMEOUT')) {
        throw new ProviderAdapterError({
          code: 'PROVIDER_TIMEOUT',
          providerId: this.id,
          message: `Тайм-аут ожидания ответа от ${this.name} (${timeoutMs} мс).`,
          retryable: true,
          statusCode: 504,
        });
      }
      if (request.signal?.aborted || reason.includes('ABORTED')) {
        throw new ProviderAdapterError({
          code: 'REQUEST_CANCELLED',
          providerId: this.id,
          message: `Запрос к ${this.name} был отменён.`,
          retryable: false,
          statusCode: 499,
        });
      }
      throw new ProviderAdapterError({
        code: 'PROVIDER_ERROR',
        providerId: this.id,
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
        statusCode: 502,
      });
    } finally {
      clearTimeout(timeoutTimer);
      request.signal?.removeEventListener('abort', forwardAbort);
    }
  }
}
