import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import {
  AIModelRouter,
  AIOrchestrator,
  AnthropicAdapter,
  GoogleGeminiAdapter,
  IntelligentModelRouter,
  OpenAIAdapter,
  ProviderAdapterError,
} from '../ai-core/index.ts';
import type {
  ExtendedProviderRequest,
  ExtendedProviderResponse,
} from '../ai-core/providers/adapters/base-mock-adapter.ts';
import { MemoryAICoreRepository } from '../database/repositories/memory-ai-core-repository.ts';
import { MemoryModelRouterRepository } from '../database/repositories/memory-model-router-repository.ts';
import { createBackendApiRouter } from '../backend/app.ts';

class CookieJar {
  private values = new Map<string, string>();
  capture(res: Response) {
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const idx = pair.indexOf('=');
      if (idx > 0) this.values.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }
  header() {
    return Array.from(this.values.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  }
  csrf() {
    return this.values.get('xqelon_csrf') ?? '';
  }
}

class FailingMockGeminiAdapter extends GoogleGeminiAdapter {
  callCount = 0;
  override async generateExtended(_request: ExtendedProviderRequest): Promise<ExtendedProviderResponse> {
    this.callCount += 1;
    throw new ProviderAdapterError({
      code: 'PROVIDER_UNAVAILABLE',
      providerId: this.id,
      message: 'Primary Gemini mock adapter temporarily unavailable.',
      retryable: true,
      statusCode: 503,
    });
  }
}

describe('Stage 4 integration: AIOrchestrator + IntelligentModelRouter + Health + Conversations', () => {
  it('routes external_ai_bridge subtasks through shared IntelligentModelRouter with policy, fallback, taskId audit, and mock_dry_run only', async () => {
    const aiCoreRepo = new MemoryAICoreRepository();
    const modelRouterRepo = new MemoryModelRouterRepository();
    const legacyRouter = new AIModelRouter();
    const router = new IntelligentModelRouter();

    const failingGemini = new FailingMockGeminiAdapter();
    router.registerAdapter(failingGemini);
    router.registerAdapter(new OpenAIAdapter());
    router.registerAdapter(new AnthropicAdapter());

    // Configure explicit user policy: prefer gemini-2.5-flash, fallback to openai-responses-general
    await modelRouterRepo.updateUserPolicy('user-stage4-int', {
      preferredModelId: 'gemini-2.5-flash',
      fallbackModelIds: ['openai-responses-general', 'anthropic-messages-general'],
      allowPaidCalls: false,
      maxFallbacks: 2,
      maxRequestsPerHour: 10,
      maxRequestsPerDay: 50,
    });

    const orchestrator = new AIOrchestrator({
      repository: aiCoreRepo,
      modelRouter: legacyRouter,
      intelligentRouter: router,
      modelRouterRepository: modelRouterRepo,
      env: {},
    });

    // Engineering prompt triggers external_ai_bridge subtask
    const task = await orchestrator.createTask({
      userId: 'user-stage4-int',
      conversationId: null,
      prompt: 'Спроектируй архитектуру REST API на TypeScript с PostgreSQL и напиши тесты безопасности.',
      executeImmediately: true,
    });

    assert.equal(failingGemini.callCount, 1, 'Expected AIOrchestrator to invoke shared IntelligentModelRouter primary adapter once');
    assert.equal(task.requiresExternalAi, true);
    assert.equal(task.status, 'completed_partial');

    const bridgeSubtask = task.plan?.subtasks.find((s) => s.executorKind === 'external_ai_bridge');
    assert.ok(bridgeSubtask, 'Expected external_ai_bridge subtask');
    assert.equal(bridgeSubtask.status, 'external_ai_required');
    assert.equal(bridgeSubtask.output?.executionMode, 'mock_dry_run');
    assert.equal(bridgeSubtask.output?.externalCallExecuted, false);
    assert.equal(bridgeSubtask.output?.realApiCalled, false);
    assert.equal(bridgeSubtask.output?.isMock, true);

    const preview = task.result?.preparedExternalRequests[0]?.routingPreview;
    assert.ok(preview, 'Expected routingPreview inside preparedExternalRequest');
    assert.equal(preview.mode, 'mock_dry_run');
    assert.equal(preview.externalCallExecuted, false);
    assert.equal(preview.realApiCalled, false);
    assert.equal(preview.isMock, true);
    assert.equal(preview.selectedProviderId, 'openai');
    assert.equal(preview.selectedModelId, 'openai-responses-general');
    assert.equal(preview.fallbackUsed, true);
    assert.equal(preview.attempts, 2);

    // Audit records linked to taskId with zero duplicates (exactly 2 attempts)
    const auditRows = await modelRouterRepo.listAudit({ userId: 'user-stage4-int', limit: 20 });
    assert.equal(auditRows.length, 2);
    assert.ok(auditRows.every((row) => row.taskId === task.id));
    assert.ok(auditRows.every((row) => row.isMock === true));

    const successRow = auditRows.find((r) => r.outcome === 'success');
    const errorRow = auditRows.find((r) => r.outcome === 'error');
    assert.ok(successRow && successRow.fallbackUsed === true && successRow.selectedModelId === 'openai-responses-general');
    assert.ok(errorRow && errorRow.errorCode === 'PROVIDER_UNAVAILABLE' && errorRow.selectedModelId === 'gemini-2.5-flash');

    // Mock usage records must NOT count as real paid cost
    const usageSummary = await modelRouterRepo.getUsageSummary({ userId: 'user-stage4-int' });
    assert.equal(usageSummary.mockRequestsCount, 2);
    assert.equal(usageSummary.realRequestsCount, 0);
    assert.equal(usageSummary.costTodayUsd, 0);
    assert.equal(usageSummary.costThisMonthUsd, 0);

    // Enforce rate limit inside AIOrchestrator and log blocked audit entry with taskId
    await modelRouterRepo.updateUserPolicy('user-stage4-int', { maxRequestsPerHour: 2 });
    const blockedTask = await orchestrator.createTask({
      userId: 'user-stage4-int',
      conversationId: null,
      prompt: 'Напиши ещё один TypeScript модуль для анализа кода и SQL запросов.',
      executeImmediately: true,
    });
    const blockedPreview = blockedTask.result?.preparedExternalRequests[0]?.routingPreview;
    assert.ok(blockedPreview);
    assert.equal(blockedPreview.errorCode, 'RATE_LIMIT_HOUR_EXCEEDED');
    assert.equal(blockedPreview.externalCallExecuted, false);
    assert.equal(failingGemini.callCount, 1, 'Rate-limited task must not hit adapter');

    const auditAfterLimit = await modelRouterRepo.listAudit({ userId: 'user-stage4-int', limit: 20 });
    const blockedAudit = auditAfterLimit.find((r) => r.taskId === blockedTask.id);
    assert.ok(blockedAudit && blockedAudit.outcome === 'blocked' && blockedAudit.errorCode === 'RATE_LIMIT_HOUR_EXCEEDED');
  });

  it('wires REST /api/v1/ai-core/tasks, /api/health distinct counts, and honest /api/v1/conversations note on one shared router', async () => {
    const built = createBackendApiRouter({ env: { NODE_ENV: 'test' } });
    const app = express();
    app.set('trust proxy', 1);
    app.use('/api', built.apiRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const jar = new CookieJar();

    try {
      // Health API reports exact separate DB catalog vs in-memory adapter counts
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        aiCore: {
          registeredProviders: number;
          registeredModels: number;
          registeredExternalAdapters: number;
          registeredAdapterModels: number;
          catalogProvidersCount: number;
          catalogModelsCount: number;
          inferenceEnabled: boolean;
        };
      };
      assert.equal(health.aiCore.inferenceEnabled, false);
      assert.equal(health.aiCore.registeredProviders, 4);
      assert.equal(health.aiCore.registeredModels, 5);
      assert.equal(health.aiCore.registeredExternalAdapters, 4);
      assert.equal(health.aiCore.registeredAdapterModels, 5);
      assert.equal(health.aiCore.catalogProvidersCount, 5);
      assert.equal(health.aiCore.catalogModelsCount, 6);

      // Register user & save routing policy
      const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          'X-Requested-With': 'XQELON-AI',
        },
        body: JSON.stringify({
          email: 'int-user@xqelon.test',
          password: 'IntPassword!2026',
          displayName: 'Integration User',
        }),
      });
      jar.capture(regRes);
      assert.equal(regRes.status, 201);

      const headers = {
        'Content-Type': 'application/json',
        Cookie: jar.header(),
        Origin: baseUrl,
        'X-Requested-With': 'XQELON-AI',
        'X-CSRF-Token': jar.csrf(),
      };

      const policyRes = await fetch(`${baseUrl}/api/v1/models/policy`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          preferredModelId: 'anthropic-messages-general',
          fallbackModelIds: ['openai-responses-general'],
          allowPaidCalls: false,
        }),
      });
      assert.equal(policyRes.status, 200);

      // Create AI task via REST -> uses shared intelligentRouter & applies saved policy
      const taskRes = await fetch(`${baseUrl}/api/v1/ai-core/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: 'Напиши REST API сервис и SQL миграцию PostgreSQL с юнит-тестами.',
          executeImmediately: true,
        }),
      });
      assert.equal(taskRes.status, 201);
      const taskBody = (await taskRes.json()) as {
        data: {
          id: string;
          result: {
            preparedExternalRequests: Array<{
              routingPreview?: {
                mode: string;
                externalCallExecuted: boolean;
                realApiCalled: boolean;
                selectedModelId: string;
              };
            }>;
          };
        };
      };
      const preview = taskBody.data.result.preparedExternalRequests[0]?.routingPreview;
      assert.ok(preview);
      assert.equal(preview.mode, 'mock_dry_run');
      assert.equal(preview.externalCallExecuted, false);
      assert.equal(preview.realApiCalled, false);
      assert.equal(preview.selectedModelId, 'anthropic-messages-general');

      // Audit endpoint returns record linked to created task.id
      const auditRes = await fetch(`${baseUrl}/api/v1/models/audit`, {
        headers: { Cookie: jar.header() },
      });
      assert.equal(auditRes.status, 200);
      const auditBody = (await auditRes.json()) as {
        data: Array<{ taskId: string | null; isMock: boolean; selectedModelId: string }>;
      };
      assert.equal(auditBody.data.length, 1);
      assert.equal(auditBody.data[0].taskId, taskBody.data.id);
      assert.equal(auditBody.data[0].isMock, true);
      assert.equal(auditBody.data[0].selectedModelId, 'anthropic-messages-general');

      // Conversations endpoint honestly reports chat does not invoke AI Core yet
      const convRes = await fetch(`${baseUrl}/api/v1/conversations`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'Audit Chat' }),
      });
      const convId = ((await convRes.json()) as { data: { id: string } }).data.id;
      const msgRes = await fetch(`${baseUrl}/api/v1/conversations/${convId}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: 'Привет' }),
      });
      assert.equal(msgRes.status, 201);
      const msgMeta = ((await msgRes.json()) as { meta: { aiCoreConnected: boolean; note: string } }).meta;
      assert.equal(msgMeta.aiCoreConnected, false);
      assert.ok(msgMeta.note.includes('пока не вызывает AI Core'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
