import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  AIModelRouter,
  AnthropicAdapter,
  CoreNotConnectedError,
  CustomOfficialApiAdapter,
  GoogleGeminiAdapter,
  IntelligentModelRouter,
  OpenAIAdapter,
  ProviderAdapterError,
  RoutingError,
  selectCandidateChain,
} from '../ai-core/index.ts';
import { MemoryModelRouterRepository } from '../database/repositories/memory-model-router-repository.ts';
import { createBackendApp } from '../backend/app.ts';

async function startTestServer(envOverrides: NodeJS.ProcessEnv = {}) {
  const app = createBackendApp({ env: { NODE_ENV: 'test', ...envOverrides } });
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

async function registerAndLogin(
  baseUrl: string,
  jar: CookieJar,
  path: '/api/v1/auth/bootstrap-owner' | '/api/v1/auth/register',
  payload: Record<string, string>,
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      'X-Requested-With': 'XQELON-AI',
    },
    body: JSON.stringify(payload),
  });
  jar.capture(res);
  assert.equal(res.status, 201, `Expected 201 from ${path}, got ${res.status}`);
  return (await res.json()) as { data: { user: { id: string; role: string } } };
}

function createPopulatedRouter(): IntelligentModelRouter {
  const router = new IntelligentModelRouter();
  router.registerAdapter(new GoogleGeminiAdapter());
  router.registerAdapter(new OpenAIAdapter());
  router.registerAdapter(new AnthropicAdapter());
  router.registerAdapter(new CustomOfficialApiAdapter());
  return router;
}

describe('Stage 4 AI Model Router: adapters, capability routing, fallback, limits, security, and RBAC', () => {
  it('supports unified adapter contract across all 4 official provider adapters and blocks live calls', async () => {
    const adapters = [
      new GoogleGeminiAdapter(),
      new OpenAIAdapter(),
      new AnthropicAdapter(),
      new CustomOfficialApiAdapter(),
    ];

    for (const adapter of adapters) {
      assert.ok(adapter.id.length > 0);
      assert.ok(adapter.listModels().length > 0);
      assert.ok(adapter.listExtendedModels().length > 0);

      const health = await adapter.checkHealth({});
      assert.equal(health.configured, false);
      assert.equal(health.status, 'awaiting_key');
      assert.equal(health.available, true);

      // Must refuse real/live calls in Stage 4
      await assert.rejects(
        () =>
          adapter.generateExtended({
            conversationId: 'test-conv',
            modelId: adapter.listModels()[0].id,
            messages: [{ role: 'user', content: 'hello' }],
            mockOnly: false,
          }),
        (err: unknown) =>
          err instanceof ProviderAdapterError &&
          err.code === 'LIVE_CALLS_DISABLED' &&
          err.statusCode === 403,
      );

      // Safe mock response works and returns token accounting
      const mockRes = await adapter.generateExtended({
        conversationId: 'test-conv',
        modelId: adapter.listModels()[0].id,
        messages: [{ role: 'user', content: 'Привет, проверь контракт' }],
        mockOnly: true,
        mockBehavior: { mode: 'ok', delayMs: 2 },
      });
      assert.equal(mockRes.isMock, true);
      assert.equal(mockRes.providerId, adapter.id);
      assert.ok(mockRes.tokenUsage && mockRes.tokenUsage.totalTokens > 0);
    }
  });

  it('handles timeout, AbortSignal cancellation, and secret redaction in adapter errors', async () => {
    const fakeKey = 'AIzaSyFakeUnitTestSecretKey1234567890';
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = fakeKey;

    try {
      const adapter = new GoogleGeminiAdapter();

      // Timeout
      await assert.rejects(
        () =>
          adapter.generateExtended({
            conversationId: 'c1',
            modelId: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'timeout test' }],
            timeoutMs: 30,
            mockOnly: true,
            mockBehavior: { mode: 'timeout', delayMs: 120 },
          }),
        (err: unknown) => err instanceof ProviderAdapterError && err.code === 'PROVIDER_TIMEOUT',
      );

      // AbortSignal cancellation
      const ac = new AbortController();
      setTimeout(() => ac.abort(), 15);
      await assert.rejects(
        () =>
          adapter.generateExtended({
            conversationId: 'c2',
            modelId: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'cancel test' }],
            timeoutMs: 2000,
            signal: ac.signal,
            mockOnly: true,
            mockBehavior: { mode: 'ok', delayMs: 200 },
          }),
        (err: unknown) => err instanceof ProviderAdapterError && err.code === 'REQUEST_CANCELLED',
      );

      // Secret redaction in error message
      await assert.rejects(
        () =>
          adapter.generateExtended({
            conversationId: 'c3',
            modelId: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'error test' }],
            mockOnly: true,
            mockBehavior: { mode: 'error', errorMessage: `Upstream rejected key ${fakeKey}` },
          }),
        (err: unknown) =>
          err instanceof ProviderAdapterError &&
          err.code === 'PROVIDER_ERROR' &&
          !err.message.includes(fakeKey),
      );
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('selects models by capability, enforces safe defaults, and rejects incompatible capabilities', async () => {
    const repo = new MemoryModelRouterRepository();
    const providers = await repo.listProviders({});
    const models = await repo.listModels();
    const policy = await repo.getUserPolicy('u-1');
    const usage = await repo.getUsageSummary({ userId: 'u-1' });

    // Defaults must keep external providers disabled and allowPaidCalls false
    assert.equal(policy.allowPaidCalls, false);
    for (const p of providers) {
      if (p.providerKind === 'external_official_api') {
        assert.equal(p.enabled, false);
        assert.equal(p.allowPaidCalls, false);
      }
    }

    // Video capability selects Gemini models only (conservative catalog)
    const videoSelection = selectCandidateChain(
      {
        userId: 'u-1',
        prompt: 'Analyze video frame sequence',
        requiredCapabilities: ['video'],
        complexity: 'complex',
      },
      { providers, models, policy, usage },
    );
    assert.ok(videoSelection.candidates.length >= 1);
    assert.ok(videoSelection.candidates.every((c) => c.provider.id === 'google-gemini'));

    // Coding + images excludes internal core and custom text-only template
    const codingImgSelection = selectCandidateChain(
      {
        userId: 'u-1',
        prompt: 'Build UI from screenshot',
        requiredCapabilities: ['coding', 'images'],
        complexity: 'moderate',
      },
      { providers, models, policy, usage },
    );
    assert.ok(codingImgSelection.candidates.length >= 1);
    assert.ok(
      codingImgSelection.candidates.every(
        (c) => c.model.id !== 'xqelon-core-coordinator-v1' && c.model.id !== 'custom-official-text',
      ),
    );

    // Non-mock selection rejects everything when providers are disabled & allowPaidCalls=false
    const liveCandidates = selectCandidateChain(
      {
        userId: 'u-1',
        prompt: 'Need video',
        requiredCapabilities: ['video'],
        complexity: 'moderate',
        forceMockMode: false,
      },
      { providers, models, policy, usage },
    );
    assert.equal(liveCandidates.candidates.length, 0);
    assert.ok(liveCandidates.rejectedReasons.length > 0);

    // Incompatible capability combination returns NO_COMPATIBLE_MODEL
    const router = createPopulatedRouter();
    await assert.rejects(
      () =>
        router.routeWithFallback(
          {
            userId: 'u-1',
            prompt: 'Impossible task',
            requiredCapabilities: ['nonexistent' as never],
            complexity: 'simple',
          },
          { providers, models, policy, usage },
        ),
      (err: unknown) => err instanceof RoutingError && err.code === 'NO_COMPATIBLE_MODEL',
    );
  });

  it('triggers ordered fallback on unavailable/timeout, blocks unsafe retry, and enforces rate limits', async () => {
    const repo = new MemoryModelRouterRepository();
    const router = createPopulatedRouter();
    const providers = await repo.listProviders({});
    const models = await repo.listModels();
    const policy = await repo.updateUserPolicy('u-1', {
      preferredModelId: 'gemini-2.5-flash',
      fallbackModelIds: ['openai-responses-general', 'anthropic-messages-general'],
      maxFallbacks: 2,
      timeoutMs: 80,
      allowUnsafeRetry: false,
    });
    const usage = await repo.getUsageSummary({ userId: 'u-1' });

    // Unavailable primary -> falls back to openai-responses-general
    const fallbackRes = await router.routeWithFallback(
      {
        userId: 'u-1',
        prompt: 'Test unavailable fallback',
        requiredCapabilities: ['coding'],
        complexity: 'moderate',
        isSafeToRetry: true,
        mockBehaviorsByModel: {
          'gemini-2.5-flash': { mode: 'unavailable', delayMs: 2 },
          'openai-responses-general': { mode: 'ok', delayMs: 2 },
        },
      },
      { providers, models, policy, usage },
    );
    assert.equal(fallbackRes.fallbackUsed, true);
    assert.equal(fallbackRes.realApiCalled, false);
    assert.equal(fallbackRes.selectedModelId, 'openai-responses-general');
    assert.equal(fallbackRes.attempts.length, 2);
    assert.equal(fallbackRes.attempts[0].errorCode, 'PROVIDER_UNAVAILABLE');
    assert.equal(fallbackRes.attempts[1].outcome, 'success');

    // Timeout on primary -> falls back to next model
    const timeoutRes = await router.routeWithFallback(
      {
        userId: 'u-1',
        prompt: 'Test timeout fallback',
        requiredCapabilities: ['coding'],
        complexity: 'moderate',
        isSafeToRetry: true,
        mockBehaviorsByModel: {
          'gemini-2.5-flash': { mode: 'timeout', delayMs: 200 },
          'openai-responses-general': { mode: 'ok', delayMs: 2 },
        },
      },
      { providers, models, policy, usage },
    );
    assert.equal(timeoutRes.fallbackUsed, true);
    assert.equal(timeoutRes.attempts[0].errorCode, 'PROVIDER_TIMEOUT');
    assert.equal(timeoutRes.selectedModelId, 'openai-responses-general');

    // Non-idempotent (isSafeToRetry: false) blocks fallback retry
    await assert.rejects(
      () =>
        router.routeWithFallback(
          {
            userId: 'u-1',
            prompt: 'Non-idempotent payment action',
            requiredCapabilities: ['coding'],
            complexity: 'critical',
            isSafeToRetry: false,
            mockBehaviorsByModel: {
              'gemini-2.5-flash': { mode: 'error', delayMs: 2 },
              'openai-responses-general': { mode: 'ok', delayMs: 2 },
            },
          },
          { providers, models, policy, usage },
        ),
      (err: unknown) =>
        err instanceof RoutingError &&
        err.code === 'ALL_MODELS_FAILED' &&
        err.attempts.length === 1,
    );

    // Rate limit enforcement
    const cappedPolicy = await repo.updateUserPolicy('u-1', { maxRequestsPerHour: 1 });
    await assert.rejects(
      () =>
        router.routeWithFallback(
          {
            userId: 'u-1',
            prompt: 'Rate limit test',
            requiredCapabilities: ['text'],
            complexity: 'simple',
          },
          {
            providers,
            models,
            policy: cappedPolicy,
            usage: { ...usage, requestsLastHour: 1 },
          },
        ),
      (err: unknown) =>
        err instanceof RoutingError &&
        err.code === 'RATE_LIMIT_HOUR_EXCEEDED' &&
        err.statusCode === 429,
    );
  });

  it('preserves Stage 1-3 AIModelRouter.dispatch() backward compatibility', async () => {
    const legacyRouter = new AIModelRouter();
    await assert.rejects(
      () =>
        legacyRouter.dispatch(
          {
            strategy: 'single',
            targetModelId: 'gemini-2.5-flash',
            timeoutMs: 5000,
          },
          {
            conversationId: 'legacy-conv',
            modelId: 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'ping' }],
          },
        ),
      (err: unknown) => err instanceof CoreNotConnectedError && err.statusCode === 501,
    );
  });

  it('enforces auth, RBAC, user isolation, secret safety, and live-call blocking on /api/v1/models', async () => {
    const secretGemini = 'GEMINI_SUPER_SECRET_KEY_VALUE_999';
    const srv = await startTestServer({ GEMINI_API_KEY: secretGemini });
    const ownerJar = new CookieJar();
    const userJar = new CookieJar();

    try {
      // Unauthenticated request rejected
      const unauth = await fetch(`${srv.baseUrl}/api/v1/models/overview`);
      assert.equal(unauth.status, 401);

      await registerAndLogin(srv.baseUrl, ownerJar, '/api/v1/auth/bootstrap-owner', {
        email: 'owner@xqelon.test',
        password: 'OwnerPassword!2026',
        displayName: 'Owner',
      });
      await registerAndLogin(srv.baseUrl, userJar, '/api/v1/auth/register', {
        email: 'user@xqelon.test',
        password: 'UserPassword!2026',
        displayName: 'Regular User',
      });

      // Overview never leaks env key values
      const ovRes = await fetch(`${srv.baseUrl}/api/v1/models/overview`, {
        headers: { Cookie: userJar.header() },
      });
      assert.equal(ovRes.status, 200);
      const ovText = await ovRes.text();
      assert.equal(ovText.includes(secretGemini), false);
      const ov = JSON.parse(ovText) as {
        data: {
          liveExternalCallsEnabled: boolean;
          defaultAllowPaidCalls: boolean;
          defaultProviderEnabled: boolean;
          providers: Array<{ id: string; keyConfigured: boolean; enabled: boolean }>;
        };
      };
      assert.equal(ov.data.liveExternalCallsEnabled, false);
      assert.equal(ov.data.defaultAllowPaidCalls, false);
      assert.equal(ov.data.defaultProviderEnabled, false);
      const gemini = ov.data.providers.find((p) => p.id === 'google-gemini');
      assert.ok(gemini);
      assert.equal(gemini.keyConfigured, true);
      assert.equal(gemini.enabled, false);

      // RBAC: regular USER cannot mutate provider configs
      const forbiddenPatch = await fetch(`${srv.baseUrl}/api/v1/models/providers/google-gemini`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userJar.header(),
          Origin: srv.baseUrl,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': userJar.csrf(),
        },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(forbiddenPatch.status, 403);

      // RBAC: OWNER can mutate provider config
      const ownerPatch = await fetch(`${srv.baseUrl}/api/v1/models/providers/google-gemini`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: ownerJar.header(),
          Origin: srv.baseUrl,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': ownerJar.csrf(),
        },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(ownerPatch.status, 200);

      // Live call request is explicitly blocked with 403
      const liveBlocked = await fetch(`${srv.baseUrl}/api/v1/models/simulate-route`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userJar.header(),
          Origin: srv.baseUrl,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': userJar.csrf(),
        },
        body: JSON.stringify({
          prompt: 'Try live call',
          requiredCapabilities: ['coding'],
          live: true,
        }),
      });
      assert.equal(liveBlocked.status, 403);

      // User simulates route with fallback and persists audit/usage
      const simRes = await fetch(`${srv.baseUrl}/api/v1/models/simulate-route`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userJar.header(),
          Origin: srv.baseUrl,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': userJar.csrf(),
        },
        body: JSON.stringify({
          prompt: 'Проверь fallback через REST API',
          requiredCapabilities: ['coding'],
          complexity: 'moderate',
          isSafeToRetry: true,
          preferredModelId: 'gemini-2.5-flash',
          simulateFailureOnModelId: 'gemini-2.5-flash',
          simulateFailureMode: 'unavailable',
        }),
      });
      assert.equal(simRes.status, 200);
      const simBody = (await simRes.json()) as {
        data: { fallbackUsed: boolean; realApiCalled: boolean; attempts: unknown[] };
      };
      assert.equal(simBody.data.fallbackUsed, true);
      assert.equal(simBody.data.realApiCalled, false);
      assert.equal(simBody.data.attempts.length, 2);

      // User isolation: OWNER default audit/usage does NOT see regular user's records
      const ownerOwnAudit = (await (
        await fetch(`${srv.baseUrl}/api/v1/models/audit`, {
          headers: { Cookie: ownerJar.header() },
        })
      ).json()) as { data: unknown[] };
      assert.equal(ownerOwnAudit.data.length, 0);

      // Regular user trying ?scope=all only sees own records (2 attempts), while OWNER sees all
      const ownerAllAudit = (await (
        await fetch(`${srv.baseUrl}/api/v1/models/audit?scope=all`, {
          headers: { Cookie: ownerJar.header() },
        })
      ).json()) as { data: unknown[] };
      assert.equal(ownerAllAudit.data.length, 2);

      const userAudit = (await (
        await fetch(`${srv.baseUrl}/api/v1/models/audit`, {
          headers: { Cookie: userJar.header() },
        })
      ).json()) as { data: unknown[] };
      assert.equal(userAudit.data.length, 2);
    } finally {
      await srv.close();
    }
  });
});
