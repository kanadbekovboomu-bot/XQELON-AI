import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  AIModelRouter,
  AIOrchestrator,
  analyzeRequest,
  assessActionRisk,
  buildExecutionPlan,
  computeExecutionWaves,
  CyclicPlanError,
  executeWithRetryAndTimeout,
  StepTimeoutError,
} from '../ai-core/index.ts';
import { MemoryAICoreRepository } from '../database/repositories/memory-ai-core-repository.ts';
import { createBackendApp } from '../backend/app.ts';

async function startTestServer() {
  const app = createBackendApp({ env: { NODE_ENV: 'test' } });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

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

describe('Stage 3 Own AI Core: understanding, planning, execution, approvals, and API', () => {
  it('analyzes intent, context, complexity, external AI requirement, and risk accurately', () => {
    const codeAnalysis = analyzeRequest(
      'Напиши архитектуру REST API и SQL миграцию PostgreSQL с тестами и проверкой безопасности.',
      [{ role: 'user', content: 'Работаем над XQELON AI' }],
    );
    assert.equal(codeAnalysis.engine, 'deterministic_heuristic_analyzer');
    assert.equal(codeAnalysis.intent, 'code_engineering');
    assert.equal(codeAnalysis.contextMessageCount, 1);
    assert.equal(codeAnalysis.requiresExternalAi, true);
    assert.ok(codeAnalysis.requiredTools.includes('code_analyzer'));
    assert.ok(codeAnalysis.requiredTools.includes('context_reader'));
    assert.ok(codeAnalysis.requiredTools.includes('external_ai_bridge'));

    const risk = assessActionRisk('Удалить все таблицы в production базе данных и оплатить подписку');
    assert.equal(risk.requiresHumanApproval, true);
    assert.equal(risk.level, 'critical');
    assert.ok(risk.categories.includes('destructive'));
    assert.ok(risk.categories.includes('financial'));
  });

  it('builds acyclic DAG plans with execution waves and rejects cycles', () => {
    const analysis = analyzeRequest('Составь план запуска проекта: этап 1 анализ, этап 2 тесты, затем релиз.');
    const plan = buildExecutionPlan('Составь план запуска проекта: этап 1 анализ, этап 2 тесты, затем релиз.', analysis);
    assert.ok(plan.subtasks.length >= 3);
    assert.equal(plan.executionOrder.length, plan.subtasks.length);
    assert.ok(plan.waves.length >= 2);

    assert.throws(() => {
      computeExecutionWaves([
        {
          stepKey: 'a',
          orderIndex: 0,
          title: 'A',
          description: 'A',
          executorKind: 'core_internal',
          dependsOn: ['b'],
          maxRetries: 0,
          timeoutMs: 1000,
          requiresApproval: false,
          approvalReason: null,
        },
        {
          stepKey: 'b',
          orderIndex: 1,
          title: 'B',
          description: 'B',
          executorKind: 'core_internal',
          dependsOn: ['a'],
          maxRetries: 0,
          timeoutMs: 1000,
          requiresApproval: false,
          approvalReason: null,
        },
      ]);
    }, CyclicPlanError);
  });

  it('handles retry policy and per-step timeout in Execution Engine', async () => {
    let calls = 0;
    const retried = await executeWithRetryAndTimeout(
      async (attempt) => {
        calls += 1;
        if (attempt < 2) throw new Error('transient error');
        return 'recovered';
      },
      { maxRetries: 2, timeoutMs: 500, baseBackoffMs: 10 },
    );
    assert.equal(retried.result, 'recovered');
    assert.equal(retried.attempts, 2);
    assert.equal(calls, 2);

    await assert.rejects(
      async () => {
        await executeWithRetryAndTimeout(
          () => new Promise((resolve) => setTimeout(resolve, 250)),
          { maxRetries: 0, timeoutMs: 30 },
        );
      },
      StepTimeoutError,
    );
  });

  it('pauses high-risk tasks for human approval, resumes on approve, and cancels on reject', async () => {
    const repo = new MemoryAICoreRepository();
    const orchestrator = new AIOrchestrator({
      repository: repo,
      modelRouter: new AIModelRouter(),
    });

    const risky = await orchestrator.createTask({
      userId: 'user-1',
      conversationId: null,
      prompt: 'Удалить базу данных production и сбросить все таблицы',
    });
    assert.equal(risky.status, 'awaiting_approval');
    assert.equal(risky.approvals.length, 1);
    assert.equal(risky.approvals[0].status, 'pending');
    assert.ok(risky.checkpoints.length >= 2);

    const approved = await orchestrator.decideApproval({
      taskId: risky.id,
      approvalId: risky.approvals[0].id,
      decidedByUserId: 'user-1',
      decision: 'approve',
      note: 'Подтверждено в тестовом контуре',
    });
    assert.ok(approved);
    assert.equal(approved.approvalStatus, 'approved');
    assert.equal(approved.task.status, 'completed');
    assert.equal(approved.task.result?.verification.passed, true);

    const risky2 = await orchestrator.createTask({
      userId: 'user-1',
      conversationId: null,
      prompt: 'Перевести деньги с карты для оплаты сервиса',
    });
    assert.equal(risky2.status, 'awaiting_approval');

    const rejected = await orchestrator.decideApproval({
      taskId: risky2.id,
      approvalId: risky2.approvals[0].id,
      decidedByUserId: 'user-1',
      decision: 'reject',
      note: 'Запрещено',
    });
    assert.ok(rejected);
    assert.equal(rejected.approvalStatus, 'rejected');
    assert.equal(rejected.task.status, 'cancelled');
  });

  it('recovers cleanly when a subtask fails by skipping dependent steps', async () => {
    const repo = new MemoryAICoreRepository();
    const orchestrator = new AIOrchestrator({
      repository: repo,
      modelRouter: new AIModelRouter(),
      subtaskOverrides: {
        validate_policy: async () => {
          throw new Error('policy engine error');
        },
      },
    });

    const task = await orchestrator.createTask({
      userId: 'user-1',
      conversationId: null,
      prompt: 'Короткий тест',
    });
    const failedSubtask = task.plan?.subtasks.find((s) => s.stepKey === 'validate_policy');
    const finalSubtask = task.plan?.subtasks.find((s) => s.stepKey === 'verify_and_synthesize');
    assert.equal(failedSubtask?.status, 'failed');
    assert.equal(finalSubtask?.status, 'skipped');
    assert.equal(task.status, 'completed_partial');
  });

  it('enforces auth, RBAC isolation, task API endpoints, and cancellation over HTTP', async () => {
    const srv = await startTestServer();
    try {
      // Unauthenticated request denied
      const unauth = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks`);
      assert.equal(unauth.status, 401);

      // Register user A
      const jarA = new CookieJar();
      const regA = await fetch(`${srv.baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XQELON-AI' },
        body: JSON.stringify({
          email: 'core-user-a@example.com',
          password: 'StrongPassword123!',
          displayName: 'Core User A',
        }),
      });
      jarA.capture(regA);
      assert.equal(regA.status, 201);

      // Register user B
      const jarB = new CookieJar();
      const regB = await fetch(`${srv.baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XQELON-AI' },
        body: JSON.stringify({
          email: 'core-user-b@example.com',
          password: 'StrongPassword123!',
          displayName: 'Core User B',
        }),
      });
      jarB.capture(regB);
      assert.equal(regB.status, 201);

      // User A creates a risky task -> pauses at awaiting_approval
      const createRes = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': jarA.csrf(),
          Cookie: jarA.header(),
        },
        body: JSON.stringify({ prompt: 'Удалить все таблицы в базе данных production' }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()).data;
      assert.equal(created.status, 'awaiting_approval');

      // Plan / status / result endpoints work for owner A
      const planRes = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks/${created.id}/plan`, {
        headers: { Cookie: jarA.header() },
      });
      assert.equal(planRes.status, 200);
      assert.ok((await planRes.json()).data.subtasks.length >= 4);

      const statusRes = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks/${created.id}/status`, {
        headers: { Cookie: jarA.header() },
      });
      assert.equal(statusRes.status, 200);
      assert.equal((await statusRes.json()).data.status, 'awaiting_approval');

      const resultRes = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks/${created.id}/result`, {
        headers: { Cookie: jarA.header() },
      });
      assert.equal(resultRes.status, 200);

      // User B MUST get 403 on User A's task
      const forbiddenRes = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks/${created.id}`, {
        headers: { Cookie: jarB.header() },
      });
      assert.equal(forbiddenRes.status, 403);

      // User A cancels task
      const cancelRes = await fetch(`${srv.baseUrl}/api/v1/ai-core/tasks/${created.id}/cancel`, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': jarA.csrf(),
          Cookie: jarA.header(),
        },
      });
      assert.equal(cancelRes.status, 200);
      assert.equal((await cancelRes.json()).data.status, 'cancelled');
    } finally {
      await srv.close();
    }
  });
});
