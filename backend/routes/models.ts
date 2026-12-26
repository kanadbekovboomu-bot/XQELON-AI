/**
 * Protected Stage 4 REST API for XQELON AI Model Router.
 *
 * Security invariants:
 * - Never returns API key values or secret fragments.
 * - Users can only inspect/edit their own routing policy, usage, and audit records.
 * - Only ADMIN / OWNER can mutate provider configurations or view ?scope=all.
 * - Real paid external API calls are disabled in Stage 4 (mock dry-run only).
 */

import { Router } from 'express';
import {
  APP_STAGE,
} from '../../shared/constants.ts';
import type { ModelCapability, ModelRouterOverviewDTO } from '../../shared/model-router-types.ts';
import {
  MODEL_CAPABILITY_CATALOG,
} from '../../ai-core/providers/capabilities.ts';
import {
  RoutingError,
  type IntelligentModelRouter,
} from '../../ai-core/router/intelligent-router.ts';
import type { MockBehaviorConfig } from '../../ai-core/providers/adapters/base-mock-adapter.ts';
import type {
  ModelRouterRepository,
  UpdateProviderConfigInput,
  UpdateRoutingPolicyInput,
} from '../../database/repositories/model-router-contracts.ts';
import { sanitizeSingleLine } from '../../shared/validation.ts';
import type { SystemLogger } from '../logger.ts';
import { AppError } from '../errors.ts';

const VALID_CAPABILITIES = new Set<string>(MODEL_CAPABILITY_CATALOG.map((c) => c.id));
const VALID_COMPLEXITY = new Set(['simple', 'moderate', 'complex', 'critical']);
const VALID_MOCK_MODES = new Set(['ok', 'timeout', 'error', 'unavailable', 'rate_limit']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validatePolicyPatch(body: unknown): UpdateRoutingPolicyInput {
  if (!isRecord(body)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект политики маршрутизации.');
  }
  const patch: UpdateRoutingPolicyInput = {};

  if (body.preferredProviderId !== undefined) {
    if (body.preferredProviderId === null || body.preferredProviderId === '') {
      patch.preferredProviderId = null;
    } else if (typeof body.preferredProviderId === 'string') {
      patch.preferredProviderId = sanitizeSingleLine(body.preferredProviderId, 64);
    } else {
      throw new AppError(400, 'VALIDATION_ERROR', 'preferredProviderId должен быть строкой или null.');
    }
  }

  if (body.preferredModelId !== undefined) {
    if (body.preferredModelId === null || body.preferredModelId === '') {
      patch.preferredModelId = null;
    } else if (typeof body.preferredModelId === 'string') {
      patch.preferredModelId = sanitizeSingleLine(body.preferredModelId, 80);
    } else {
      throw new AppError(400, 'VALIDATION_ERROR', 'preferredModelId должен быть строкой или null.');
    }
  }

  if (body.fallbackModelIds !== undefined) {
    if (!Array.isArray(body.fallbackModelIds) || body.fallbackModelIds.length > 5) {
      throw new AppError(400, 'VALIDATION_ERROR', 'fallbackModelIds должен быть массивом (максимум 5 моделей).');
    }
    patch.fallbackModelIds = body.fallbackModelIds
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => sanitizeSingleLine(item, 80));
  }

  if (body.allowPaidCalls !== undefined) {
    if (typeof body.allowPaidCalls !== 'boolean') {
      throw new AppError(400, 'VALIDATION_ERROR', 'allowPaidCalls должен быть boolean.');
    }
    patch.allowPaidCalls = body.allowPaidCalls;
  }

  if (body.allowMockMode !== undefined) {
    if (typeof body.allowMockMode !== 'boolean') {
      throw new AppError(400, 'VALIDATION_ERROR', 'allowMockMode должен быть boolean.');
    }
    patch.allowMockMode = body.allowMockMode;
  }

  if (body.allowUnsafeRetry !== undefined) {
    if (typeof body.allowUnsafeRetry !== 'boolean') {
      throw new AppError(400, 'VALIDATION_ERROR', 'allowUnsafeRetry должен быть boolean.');
    }
    patch.allowUnsafeRetry = body.allowUnsafeRetry;
  }

  const numCheck = (val: unknown, name: string, min: number, max: number): number => {
    if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
      throw new AppError(400, 'VALIDATION_ERROR', `Поле ${name} должно быть числом от ${min} до ${max}.`);
    }
    return val;
  };

  if (body.maxRequestsPerHour !== undefined) {
    patch.maxRequestsPerHour = Math.round(numCheck(body.maxRequestsPerHour, 'maxRequestsPerHour', 0, 10_000));
  }
  if (body.maxRequestsPerDay !== undefined) {
    patch.maxRequestsPerDay = Math.round(numCheck(body.maxRequestsPerDay, 'maxRequestsPerDay', 0, 100_000));
  }
  if (body.maxCostUsdPerDay !== undefined) {
    patch.maxCostUsdPerDay = Number(numCheck(body.maxCostUsdPerDay, 'maxCostUsdPerDay', 0, 10_000).toFixed(6));
  }
  if (body.maxCostUsdPerMonth !== undefined) {
    patch.maxCostUsdPerMonth = Number(numCheck(body.maxCostUsdPerMonth, 'maxCostUsdPerMonth', 0, 100_000).toFixed(6));
  }
  if (body.timeoutMs !== undefined) {
    patch.timeoutMs = Math.round(numCheck(body.timeoutMs, 'timeoutMs', 500, 120_000));
  }
  if (body.maxFallbacks !== undefined) {
    patch.maxFallbacks = Math.round(numCheck(body.maxFallbacks, 'maxFallbacks', 0, 5));
  }

  return patch;
}

function validateProviderPatch(body: unknown): UpdateProviderConfigInput {
  if (!isRecord(body)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект настроек провайдера.');
  }
  const patch: UpdateProviderConfigInput = {};

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new AppError(400, 'VALIDATION_ERROR', 'enabled должен быть boolean.');
    patch.enabled = body.enabled;
  }
  if (body.allowPaidCalls !== undefined) {
    if (typeof body.allowPaidCalls !== 'boolean') {
      throw new AppError(400, 'VALIDATION_ERROR', 'allowPaidCalls должен быть boolean.');
    }
    patch.allowPaidCalls = body.allowPaidCalls;
  }
  if (body.priority !== undefined) {
    if (typeof body.priority !== 'number' || !Number.isFinite(body.priority) || body.priority < 1 || body.priority > 999) {
      throw new AppError(400, 'VALIDATION_ERROR', 'priority должен быть числом от 1 до 999.');
    }
    patch.priority = Math.round(body.priority);
  }
  if (body.maxRequestsPerDay !== undefined) {
    if (typeof body.maxRequestsPerDay !== 'number' || body.maxRequestsPerDay < 0 || body.maxRequestsPerDay > 1_000_000) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Некорректное значение maxRequestsPerDay.');
    }
    patch.maxRequestsPerDay = Math.round(body.maxRequestsPerDay);
  }
  if (body.maxCostUsdPerDay !== undefined) {
    if (typeof body.maxCostUsdPerDay !== 'number' || body.maxCostUsdPerDay < 0 || body.maxCostUsdPerDay > 100_000) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Некорректное значение maxCostUsdPerDay.');
    }
    patch.maxCostUsdPerDay = Number(body.maxCostUsdPerDay.toFixed(6));
  }
  if (body.timeoutMs !== undefined) {
    if (typeof body.timeoutMs !== 'number' || body.timeoutMs < 500 || body.timeoutMs > 120_000) {
      throw new AppError(400, 'VALIDATION_ERROR', 'timeoutMs должен быть от 500 до 120000 мс.');
    }
    patch.timeoutMs = Math.round(body.timeoutMs);
  }
  if (body.notes !== undefined) {
    if (typeof body.notes !== 'string') throw new AppError(400, 'VALIDATION_ERROR', 'notes должен быть строкой.');
    patch.notes = sanitizeSingleLine(body.notes, 300);
  }

  return patch;
}

export function createModelsRouter(
  modelRouter: IntelligentModelRouter,
  modelRouterRepository: ModelRouterRepository,
  logger: SystemLogger,
  env: NodeJS.ProcessEnv = process.env,
): Router {
  const router = Router();

  router.get('/overview', async (_req, res, next) => {
    try {
      const [providers, models] = await Promise.all([
        modelRouterRepository.listProviders(env),
        modelRouterRepository.listModels(),
      ]);
      const overview: ModelRouterOverviewDTO = {
        stage: APP_STAGE,
        liveExternalCallsEnabled: false,
        defaultAllowPaidCalls: false,
        defaultProviderEnabled: false,
        stageBoundaryNote:
          'Этап 4: маршрутизация одной модели и fallback работают в mock-режиме. Реальные платные API отключены. Параллельный опрос и сравнение моделей относятся к этапу 5.',
        providers,
        models,
        capabilityCatalog: MODEL_CAPABILITY_CATALOG.map((c) => ({ ...c })),
      };
      res.json({ data: overview });
    } catch (error) {
      next(error);
    }
  });

  router.get('/policy', async (req, res, next) => {
    try {
      const policy = await modelRouterRepository.getUserPolicy(req.authUser!.id);
      res.json({ data: policy });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/policy', async (req, res, next) => {
    try {
      const patch = validatePolicyPatch(req.body);
      const updated = await modelRouterRepository.updateUserPolicy(req.authUser!.id, patch);
      await logger.log({
        level: 'info',
        category: 'model_router.policy_updated',
        message: 'Обновлена политика маршрутизации моделей пользователя.',
        requestId: req.requestId,
        userId: req.authUser!.id,
        metadata: {
          allowPaidCalls: updated.allowPaidCalls,
          maxRequestsPerHour: updated.maxRequestsPerHour,
          maxRequestsPerDay: updated.maxRequestsPerDay,
        },
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  // ADMIN / OWNER only: provider configuration
  router.patch('/providers/:id', async (req, res, next) => {
    try {
      const user = req.authUser!;
      if (user.role !== 'ADMIN' && user.role !== 'OWNER') {
        throw new AppError(403, 'FORBIDDEN', 'Изменять настройки провайдеров могут только ADMIN или OWNER.');
      }
      const providerId = sanitizeSingleLine(req.params.id, 64);
      const patch = validateProviderPatch(req.body);
      const updated = await modelRouterRepository.updateProvider(providerId, patch, env);
      if (!updated) {
        throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Провайдер не найден.');
      }
      await logger.log({
        level: 'security',
        category: 'model_router.provider_updated',
        message: `Администратор обновил настройки провайдера ${providerId}.`,
        requestId: req.requestId,
        userId: user.id,
        metadata: {
          providerId,
          enabled: updated.enabled,
          allowPaidCalls: updated.allowPaidCalls,
        },
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  router.get('/usage', async (req, res, next) => {
    try {
      const user = req.authUser!;
      const scopeAll =
        req.query.scope === 'all' && (user.role === 'ADMIN' || user.role === 'OWNER');
      const summary = await modelRouterRepository.getUsageSummary({
        userId: scopeAll ? undefined : user.id,
      });
      res.json({ data: summary });
    } catch (error) {
      next(error);
    }
  });

  router.get('/audit', async (req, res, next) => {
    try {
      const user = req.authUser!;
      const scopeAll =
        req.query.scope === 'all' && (user.role === 'ADMIN' || user.role === 'OWNER');
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 40;
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 40;
      const entries = await modelRouterRepository.listAudit({
        userId: scopeAll ? undefined : user.id,
        limit,
      });
      res.json({ data: entries });
    } catch (error) {
      next(error);
    }
  });

  // Safe mock dry-run router test (never calls paid/external APIs)
  router.post('/simulate-route', async (req, res, next) => {
    try {
      if (!isRecord(req.body)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект запроса маршрутизации.');
      }

      const prompt = typeof req.body.prompt === 'string' ? req.body.prompt.trim() : '';
      if (!prompt || prompt.length > 4000) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите prompt длиной от 1 до 4000 символов.');
      }

      const rawCaps = Array.isArray(req.body.requiredCapabilities)
        ? req.body.requiredCapabilities
        : ['text'];
      const requiredCapabilities = rawCaps
        .filter((c): c is string => typeof c === 'string' && VALID_CAPABILITIES.has(c)) as ModelCapability[];
      if (requiredCapabilities.length === 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите хотя бы одну корректную возможность модели.');
      }

      const complexity =
        typeof req.body.complexity === 'string' && VALID_COMPLEXITY.has(req.body.complexity)
          ? (req.body.complexity as 'simple' | 'moderate' | 'complex' | 'critical')
          : 'moderate';

      const isSafeToRetry =
        typeof req.body.isSafeToRetry === 'boolean' ? req.body.isSafeToRetry : true;

      const preferredModelId =
        typeof req.body.preferredModelId === 'string' && req.body.preferredModelId.trim()
          ? sanitizeSingleLine(req.body.preferredModelId, 80)
          : null;

      // Optional mock failure simulation for testing fallback chain
      const mockBehaviorsByModel: Record<string, MockBehaviorConfig> = {};
      if (req.body.simulateFailureOnModelId && typeof req.body.simulateFailureOnModelId === 'string') {
        const failMode =
          typeof req.body.simulateFailureMode === 'string' && VALID_MOCK_MODES.has(req.body.simulateFailureMode)
            ? (req.body.simulateFailureMode as MockBehaviorConfig['mode'])
            : 'unavailable';
        mockBehaviorsByModel[sanitizeSingleLine(req.body.simulateFailureOnModelId, 80)] = {
          mode: failMode,
        };
      }

      const userId = req.authUser!.id;
      const [providers, models, policy, usage] = await Promise.all([
        modelRouterRepository.listProviders(env),
        modelRouterRepository.listModels(),
        modelRouterRepository.getUserPolicy(userId),
        modelRouterRepository.getUsageSummary({ userId }),
      ]);

      const forceMockMode = req.body.live === true ? false : true;

      const result = await modelRouter.routeWithFallback(
        {
          userId,
          prompt,
          requiredCapabilities,
          complexity,
          isSafeToRetry,
          preferredModelId,
          forceMockMode,
          mockBehaviorsByModel,
        },
        { providers, models, policy, usage },
        {
          onAttempt: async (attempt, meta) => {
            await modelRouterRepository.recordAudit({
              userId,
              selectedProviderId: attempt.providerId,
              selectedModelId: attempt.modelId,
              requestedCapabilities: requiredCapabilities,
              complexity,
              attemptOrder: attempt.attemptOrder,
              fallbackUsed: attempt.attemptOrder > 1,
              fallbackReason: attempt.fallbackReason ?? null,
              errorCode: attempt.errorCode ?? null,
              errorMessage: attempt.errorMessage ?? null,
              latencyMs: attempt.latencyMs,
              inputTokens: meta.inputTokens,
              outputTokens: meta.outputTokens,
              estimatedCostUsd: meta.costUsd,
              isMock: meta.isMock,
              outcome: attempt.outcome,
            });
            await modelRouterRepository.recordUsage({
              userId,
              providerId: attempt.providerId,
              modelId: attempt.modelId,
              inputTokens: meta.inputTokens,
              outputTokens: meta.outputTokens,
              estimatedCostUsd: meta.costUsd,
              isMock: meta.isMock,
              outcome: attempt.outcome,
            });
          },
        },
      );

      res.json({ data: result });
    } catch (error) {
      if (error instanceof RoutingError) {
        next(new AppError(error.statusCode, error.code, error.message));
        return;
      }
      next(error);
    }
  });

  return router;
}
