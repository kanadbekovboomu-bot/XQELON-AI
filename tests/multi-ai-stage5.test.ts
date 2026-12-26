import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  appendConflictResolutionHistory,
  buildConflictsFromComparison,
  compareMultiAIResults,
  planMultiAISubtasks,
  runBoundedParallel,
  shouldUseCollectiveAI,
  synthesizeMultiAIResults,
  verifyMultiAIResults,
} from '../ai-core/index.ts';
import type { MultiAIModelResultDTO } from '../shared/multi-ai-types.ts';
import { createBackendApiRouter, createBackendApp } from '../backend/app.ts';

function extractCookies(setCookieHeaders: string[]): { cookieHeader: string; csrfToken: string } {
  const kv = new Map<string, string>();
  let csrfToken = '';
  for (const header of setCookieHeaders) {
    const firstPart = header.split(';')[0] ?? '';
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const name = firstPart.slice(0, eq).trim();
    const val = firstPart.slice(eq + 1).trim();
    kv.set(name, val);
    if (name === 'xqelon_csrf') {
      csrfToken = decodeURIComponent(val);
    }
  }
  const cookieHeader = Array.from(kv.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return { cookieHeader, csrfToken };
}

function makeMockResult(overrides: Partial<MultiAIModelResultDTO>): MultiAIModelResultDTO {
  return {
    id: overrides.id ?? 'res-1',
    runId: overrides.runId ?? 'run-1',
    subtaskId: overrides.subtaskId ?? 'sub-1',
    participantId: overrides.participantId ?? 'part-1',
    providerId: overrides.providerId ?? 'google-gemini',
    modelId: overrides.modelId ?? 'gemini-2.5-flash',
    content: overrides.content ?? 'Тестовый структурированный ответ достаточной длины для проверки.',
    status: overrides.status ?? 'success',
    isMock: overrides.isMock ?? true,
    latencyMs: overrides.latencyMs ?? 12,
    inputTokens: overrides.inputTokens ?? 20,
    outputTokens: overrides.outputTokens ?? 30,
    estimatedCostUsd: overrides.estimatedCostUsd ?? 0,
    errorCode: overrides.errorCode ?? null,
    errorMessage: overrides.errorMessage ?? null,
    metadata: overrides.metadata ?? {},
    createdAt: overrides.createdAt ?? new Date().toISOString(),
  };
}

describe('Stage 5: Multi-AI System unit tests', () => {
  it('assesses collective execution need and plans parallel or phased DAG subtasks', () => {
    const simple = shouldUseCollectiveAI('Привет');
    assert.equal(simple.required, false);
    assert.equal(simple.strategy, 'parallel_independent');

    const complexPhased = shouldUseCollectiveAI(
      'Сначала проверь архитектуру безопасности REST API, потом сравни варианты кэширования и лимиты',
    );
    assert.equal(complexPhased.required, true);
    assert.equal(complexPhased.strategy, 'phased_dag');

    const parallelPlan = planMultiAISubtasks({
      prompt: 'Аудит архитектуры API',
      strategy: 'parallel_independent',
    });
    assert.equal(parallelPlan.length, 3);
    assert.ok(parallelPlan.every((s) => s.dependsOn.length === 0));

    const phasedPlan = planMultiAISubtasks({
      prompt: 'Сначала аудит, потом ревью',
      strategy: 'phased_dag',
    });
    assert.equal(phasedPlan.length, 3);
    assert.deepEqual(phasedPlan[2].dependsOn, ['architecture_analyst']);
  });

  it('enforces bounded maxConcurrency, timeouts, retries, error isolation, and cancellation', async () => {
    let active = 0;
    let maxObserved = 0;

    const outcomes = await runBoundedParallel(
      Array.from({ length: 6 }, (_, i) => ({
        id: `item-${i}`,
        timeoutMs: 500,
        maxRetries: 0,
        execute: async () => {
          active += 1;
          maxObserved = Math.max(maxObserved, active);
          await new Promise((r) => setTimeout(r, 20));
          active -= 1;
          if (i === 2) throw new Error('ISOLATED_FAILURE');
          return `ok-${i}`;
        },
      })),
      { maxConcurrency: 2, baseBackoffMs: 0 },
    );

    assert.ok(maxObserved <= 2, `Expected max concurrency <= 2, observed ${maxObserved}`);
    assert.equal(outcomes.filter((o) => o.status === 'completed').length, 5);
    assert.equal(outcomes.filter((o) => o.status === 'failed').length, 1);
    assert.equal(outcomes[2].status, 'failed');

    // Bounded retries
    let attempts = 0;
    const retryRes = await runBoundedParallel(
      [
        {
          id: 'retry-item',
          timeoutMs: 300,
          maxRetries: 2,
          execute: async () => {
            attempts += 1;
            if (attempts < 3) throw new Error('TRANSIENT');
            return 'recovered';
          },
        },
      ],
      { maxConcurrency: 1, baseBackoffMs: 5 },
    );
    assert.equal(retryRes[0].status, 'completed');
    assert.equal(retryRes[0].attempts, 3);

    // Timeout
    const timeoutRes = await runBoundedParallel(
      [
        {
          id: 'slow-item',
          timeoutMs: 30,
          maxRetries: 0,
          execute: async () => {
            await new Promise((r) => setTimeout(r, 150));
            return 'late';
          },
        },
      ],
      { maxConcurrency: 1, baseBackoffMs: 0 },
    );
    assert.equal(timeoutRes[0].status, 'failed');
    assert.equal(timeoutRes[0].errorCode, 'TIMEOUT');

    // Cancellation via AbortSignal
    const controller = new AbortController();
    controller.abort();
    const cancelRes = await runBoundedParallel(
      [
        {
          id: 'cancel-item',
          timeoutMs: 300,
          maxRetries: 0,
          execute: async () => 'should-not-run',
        },
      ],
      { maxConcurrency: 1, signal: controller.signal, baseBackoffMs: 0 },
    );
    assert.equal(cancelRes[0].status, 'cancelled');
  });

  it('detects matching claims, polarity/numeric contradictions, incomplete answers, and missing parts', () => {
    const r1 = makeMockResult({
      id: 'r1',
      modelId: 'gemini-2.5-flash',
      content:
        'Для сервиса рекомендуется использовать синхронный режим обработки и лимит 10 запросов в минуту. Включена строгая валидация запросов.',
    });
    const r2 = makeMockResult({
      id: 'r2',
      providerId: 'openai',
      modelId: 'openai-responses-general',
      content:
        'Для сервиса не рекомендуется использовать синхронный режим обработки и лимит 50 запросов в минуту. Включена строгая валидация запросов.',
    });
    const r3 = makeMockResult({
      id: 'r3',
      providerId: 'anthropic',
      modelId: 'anthropic-messages-general',
      content: 'Короткий ответ.',
    });

    const comparison = compareMultiAIResults({
      runId: 'run-1',
      prompt: 'Проверка синхронный режим валидация шифрование',
      results: [r1, r2, r3],
    });

    assert.ok(comparison.matchingClaims.length >= 1, 'Expected at least one matching claim');
    assert.ok(comparison.contradictions.length >= 1, 'Expected polarity/numeric contradiction');
    assert.equal(comparison.incompleteResults.length, 1);
    assert.ok(comparison.missingParts.includes('шифрование'));
    assert.ok(comparison.honestDisclaimer.includes('НЕ является объективной проверкой фактов'));
  });

  it('performs independent verification without trusting blind consensus and resolves conflicts with history', () => {
    const r1 = makeMockResult({
      id: 'r1',
      modelId: 'gemini-2.5-flash',
      content: 'Согласованный ответ про архитектуру безопасности REST API и строгую валидацию.',
    });
    const r2 = makeMockResult({
      id: 'r2',
      providerId: 'openai',
      modelId: 'openai-responses-general',
      content: 'Согласованный ответ про архитектуру безопасности REST API и строгую валидацию.',
    });

    const comparisonNoConflict = compareMultiAIResults({
      runId: 'run-2',
      prompt: 'архитектура безопасности REST API валидация',
      results: [r1, r2],
    });

    const verifications = verifyMultiAIResults({
      runId: 'run-2',
      results: [r1, r2],
      comparison: comparisonNoConflict,
      expectedSubtaskCount: 2,
    });

    const runLevel = verifications.find((v) => v.resultId === null);
    assert.ok(runLevel);
    assert.equal(runLevel.requiresExtraCheck, true);
    assert.ok(runLevel.consensusWarning.includes('НЕ гарантирует достоверность'));
    assert.ok(runLevel.checks.some((c) => c.name === 'no_blind_consensus_trust' && c.passed));

    // Conflict tracking + history + synthesis deduplication
    const cSpecs = buildConflictsFromComparison({
      runId: 'run-2',
      contradictions: [
        {
          topic: 'режим обработки',
          severity: 'high',
          claims: [
            { resultId: 'r1', modelId: 'm1', providerId: 'p1', statement: 'рекомендуется синхронный' },
            { resultId: 'r2', modelId: 'm2', providerId: 'p2', statement: 'не рекомендуется синхронный' },
          ],
          missingData: 'Нужен бенчмарк.',
        },
      ],
    });
    assert.equal(cSpecs[0].status, 'escalated_to_user');

    const conflictDto = {
      id: 'c1',
      ...cSpecs[0],
      resolutionNote: null,
      resolvedByUserId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const updated = appendConflictResolutionHistory(conflictDto, {
      actorUserId: 'user-1',
      nextStatus: 'resolved',
      note: 'Выбран асинхронный режим после проверки.',
    });
    assert.equal(updated.status, 'resolved');
    assert.equal(updated.history.length, 2);

    const synthesis = synthesizeMultiAIResults({
      runId: 'run-2',
      prompt: 'архитектура безопасности REST API валидация',
      results: [r1, r2],
      comparison: comparisonNoConflict,
      verifications,
      conflicts: [],
    });
    assert.equal(synthesis.isMock, true);
    assert.ok(synthesis.deduplicatedCount >= 1);
  });
});

describe('Stage 5: Multi-AI System REST API, shared router reuse, fallback, security & Stages 1-4 compatibility', () => {
  it('reuses a single IntelligentModelRouter instance in backend composition', () => {
    const routerBundle = createBackendApiRouter({ env: { NODE_ENV: 'test' } });
    assert.ok(routerBundle.multiAiCoordinator);
    assert.ok(routerBundle.multiAiRepository);
    assert.ok(routerBundle.intelligentRouter);
  });

  it('enforces auth, CSRF, live:true blocking (403), ownership isolation, conflict resolution, fallback, and keeps main chat disconnected', async () => {
    const app = createBackendApp({ env: { NODE_ENV: 'test' } });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Bind failed');
    const base = `http://127.0.0.1:${address.port}`;

    try {
      // Unauthenticated request rejected
      const unauthRes = await fetch(`${base}/api/v1/multi-ai/runs`);
      assert.equal(unauthRes.status, 401);

      // Register User A (first user -> bootstrap-owner) and User B
      const regA = await fetch(`${base}/api/v1/auth/bootstrap-owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XQELON-AI' },
        body: JSON.stringify({
          email: 'owner-m5@xqelon.test',
          password: 'StrongPassword123!',
          displayName: 'Owner M5',
        }),
      });
      assert.equal(regA.status, 201);
      const authA = extractCookies(regA.headers.getSetCookie());

      const regB = await fetch(`${base}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XQELON-AI' },
        body: JSON.stringify({
          email: 'userb-m5@xqelon.test',
          password: 'StrongPassword123!',
          displayName: 'User B M5',
        }),
      });
      assert.equal(regB.status, 201);
      const authB = extractCookies(regB.headers.getSetCookie());

      // Missing CSRF header rejected on POST /api/v1/multi-ai/runs
      const noCsrfRes = await fetch(`${base}/api/v1/multi-ai/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: authA.cookieHeader },
        body: JSON.stringify({ prompt: 'Test prompt' }),
      });
      assert.equal(noCsrfRes.status, 403);

      // live: true strictly blocked with 403
      const liveBlocked = await fetch(`${base}/api/v1/multi-ai/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': authA.csrfToken,
          Cookie: authA.cookieHeader,
        },
        body: JSON.stringify({ prompt: 'Test live blocked', live: true }),
      });
      assert.equal(liveBlocked.status, 403);

      // forceMockMode: false strictly blocked with 403
      const mockFalseBlocked = await fetch(`${base}/api/v1/multi-ai/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': authA.csrfToken,
          Cookie: authA.cookieHeader,
        },
        body: JSON.stringify({ prompt: 'Test mock false blocked', forceMockMode: false }),
      });
      assert.equal(mockFalseBlocked.status, 403);

      // Create run with demo contradiction & simulated failure to verify fallback + conflict detection
      const createRes = await fetch(`${base}/api/v1/multi-ai/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': authA.csrfToken,
          Cookie: authA.cookieHeader,
        },
        body: JSON.stringify({
          title: 'Тестовый аудит Multi-AI',
          prompt: 'Сначала проверь архитектуру безопасности API, потом сравни варианты и лимиты',
          maxConcurrency: 2,
          maxRetries: 1,
          includeDemoContradiction: true,
          simulateFailureOnModelId: 'gemini-2.5-flash',
          simulateFailureMode: 'unavailable',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdBody = (await createRes.json()) as {
        data: {
          id: string;
          status: string;
          forceMockMode: boolean;
          executionMode: string;
          strategy: string;
          subtasks: Array<{ status: string }>;
          participants: Array<{ fallbackUsed: boolean }>;
          results: Array<{ isMock: boolean }>;
          conflicts: Array<{ id: string; status: string }>;
          verifications: Array<{ resultId: string | null; requiresExtraCheck: boolean }>;
          synthesis: { isMock: boolean; summary: string } | null;
        };
      };
      const run = createdBody.data;
      assert.equal(run.forceMockMode, true);
      assert.equal(run.executionMode, 'mock_dry_run');
      assert.equal(run.strategy, 'phased_dag');
      assert.equal(run.subtasks.length, 3);
      assert.ok(run.results.every((r) => r.isMock === true));
      assert.ok(run.participants.some((p) => p.fallbackUsed === true), 'Expected fallback participant');
      assert.ok(run.conflicts.length >= 1, 'Expected detected demo contradiction');
      assert.equal(run.status, 'completed_with_conflicts');
      assert.ok(run.synthesis?.isMock === true);

      // User B CANNOT access User A's run
      const forbiddenGet = await fetch(`${base}/api/v1/multi-ai/runs/${run.id}`, {
        headers: { Cookie: authB.cookieHeader },
      });
      assert.equal(forbiddenGet.status, 403);

      // User A resolves the conflict -> history updated
      const conflictId = run.conflicts[0].id;
      const resolveRes = await fetch(
        `${base}/api/v1/multi-ai/runs/${run.id}/conflicts/${conflictId}/resolve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XQELON-AI',
            'X-CSRF-Token': authA.csrfToken,
            Cookie: authA.cookieHeader,
          },
          body: JSON.stringify({
            status: 'resolved',
            note: 'Подтверждён асинхронный режим и лимит 50 req/min.',
          }),
        },
      );
      assert.equal(resolveRes.status, 200);
      const resolvedBody = (await resolveRes.json()) as {
        data: { conflicts: Array<{ id: string; status: string; history: unknown[] }> };
      };
      const updatedConflict = resolvedBody.data.conflicts.find((c) => c.id === conflictId);
      assert.equal(updatedConflict?.status, 'resolved');
      assert.equal(updatedConflict?.history.length, 2);

      // Compatibility: Main chat remains NOT connected to AI Core
      const convRes = await fetch(`${base}/api/v1/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': authA.csrfToken,
          Cookie: authA.cookieHeader,
        },
        body: JSON.stringify({ title: 'Chat check' }),
      });
      assert.equal(convRes.status, 201);
      const conv = (await convRes.json()) as { data: { id: string } };
      const msgRes = await fetch(`${base}/api/v1/conversations/${conv.data.id}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': authA.csrfToken,
          Cookie: authA.cookieHeader,
        },
        body: JSON.stringify({ content: 'Проверка совместимости чата' }),
      });
      assert.equal(msgRes.status, 201);
      const msgBody = (await msgRes.json()) as { meta?: { aiCoreConnected?: boolean } };
      assert.equal(msgBody.meta?.aiCoreConnected, false);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
