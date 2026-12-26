import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it, before, after } from 'node:test';
import { createBackendApp } from '../backend/app.ts';
import { MemoryWorkspaceRepository } from '../database/repositories/memory-repository.ts';
import { generateOpaqueToken, hashOpaqueToken } from '../security/crypto.ts';

async function startTestServer(env: NodeJS.ProcessEnv = {}) {
  const repository = new MemoryWorkspaceRepository();
  const app = createBackendApp({ env, repository });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server.');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    repository,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('XQELON AI Stage 2 REST API, Auth & RBAC', () => {
  let baseUrl = '';
  let repository: MemoryWorkspaceRepository;
  let closeServer: (() => Promise<void>) | undefined;

  before(async () => {
    const started = await startTestServer({
      NODE_ENV: 'test',
      XQELON_OWNER_SETUP_KEY: 'stage2-owner-key',
      AUTH_RATE_LIMIT_MAX_ATTEMPTS: '100',
    });
    baseUrl = started.baseUrl;
    repository = started.repository;
    closeServer = started.close;
  });

  after(async () => {
    if (closeServer) await closeServer();
  });

  it('reports honest Stage 2 Hybrid Multi-AI & DB status on GET /api/health', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      status: string;
      database: { mode: string; configured: boolean; connected: boolean };
      auth: { enabled: boolean; ownerBootstrapped: boolean };
      aiCore: { architecture: string; inferenceEnabled: boolean };
    };
    assert.equal(body.status, 'ok');
    assert.equal(body.database.configured, false);
    assert.equal(body.database.mode, 'memory_until_pg_configured');
    assert.equal(body.auth.enabled, true);
    assert.equal(body.auth.ownerBootstrapped, false);
    assert.equal(body.aiCore.architecture, 'hybrid_multi_ai');
    assert.equal(body.aiCore.inferenceEnabled, false);
  });

  it('blocks unauthenticated access to private routes', async () => {
    assert.equal((await fetch(`${baseUrl}/api/v1/conversations`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/profile`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/settings`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/users`)).status, 401);
  });

  it('protects OWNER bootstrap with setup key and prevents duplicate OWNER', async () => {
    const wrongKeyRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap-owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@xqelon.test',
        password: 'OwnerPassword123',
        displayName: 'Владелец',
        setupKey: 'wrong-key',
      }),
    });
    assert.equal(wrongKeyRes.status, 403);

    const ownerRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap-owner`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Transport': 'bearer',
      },
      body: JSON.stringify({
        email: 'owner@xqelon.test',
        password: 'OwnerPassword123',
        displayName: 'Владелец',
        setupKey: 'stage2-owner-key',
      }),
    });
    assert.equal(ownerRes.status, 201);
    const ownerSession = (await ownerRes.json()) as {
      data: { token: string; user: { id: string; role: string } };
    };
    assert.equal(ownerSession.data.user.role, 'OWNER');

    // Second OWNER attempt must be permanently blocked
    const dupRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap-owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner2@xqelon.test',
        password: 'OwnerPassword123',
        displayName: 'Второй',
        setupKey: 'stage2-owner-key',
      }),
    });
    assert.equal(dupRes.status, 409);
  });

  it('enforces USER role on registration, isolates per-user conversations, and guards RBAC', async () => {
    // Register User A attempting role escalation in body (must still receive USER)
    const regA = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Transport': 'bearer',
      },
      body: JSON.stringify({
        email: 'alice@xqelon.test',
        password: 'AlicePassword123',
        displayName: 'Алиса',
        role: 'OWNER',
      }),
    });
    assert.equal(regA.status, 201);
    const sessionA = (await regA.json()) as {
      data: { token: string; user: { id: string; role: string } };
    };
    assert.equal(sessionA.data.user.role, 'USER');

    // Register User B
    const regB = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Transport': 'bearer',
      },
      body: JSON.stringify({
        email: 'bob@xqelon.test',
        password: 'BobPassword123',
        displayName: 'Боб',
      }),
    });
    assert.equal(regB.status, 201);
    const sessionB = (await regB.json()) as {
      data: { token: string; user: { id: string; role: string } };
    };

    // User A creates a private conversation and message
    const convRes = await fetch(`${baseUrl}/api/v1/conversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionA.data.token}`,
      },
      body: JSON.stringify({ title: 'Секретный чат Алисы' }),
    });
    assert.equal(convRes.status, 201);
    const convA = (await convRes.json()) as { data: { id: string } };

    // User B CANNOT access, rename, or delete User A's conversation
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/conversations/${convA.data.id}`, {
          headers: { Authorization: `Bearer ${sessionB.data.token}` },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/conversations/${convA.data.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${sessionB.data.token}` },
        })
      ).status,
      404,
    );

    // Regular USER CANNOT access admin endpoints
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/admin/users`, {
          headers: { Authorization: `Bearer ${sessionA.data.token}` },
        })
      ).status,
      403,
    );

    // Login as OWNER and promote Alice to ADMIN
    const ownerLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Transport': 'bearer',
      },
      body: JSON.stringify({ email: 'owner@xqelon.test', password: 'OwnerPassword123' }),
    });
    const ownerToken = ((await ownerLogin.json()) as { data: { token: string } }).data.token;

    const promoteRes = await fetch(`${baseUrl}/api/v1/admin/users/${sessionA.data.user.id}/role`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ role: 'ADMIN' }),
    });
    assert.equal(promoteRes.status, 200);

    // Now Alice (ADMIN) can view logs & providers, but still cannot promote someone to OWNER
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/admin/logs`, {
          headers: { Authorization: `Bearer ${sessionA.data.token}` },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/admin/users/${sessionB.data.user.id}/role`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionA.data.token}`,
          },
          body: JSON.stringify({ role: 'ADMIN' }),
        })
      ).status,
      403,
    );
  });

  it('supports profile update, logout session revocation, password reset, and brute-force lockout', async () => {
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Transport': 'bearer',
      },
      body: JSON.stringify({ email: 'bob@xqelon.test', password: 'BobPassword123' }),
    });
    const bobSession = (await loginRes.json()) as {
      data: { token: string; user: { id: string } };
    };

    const profileRes = await fetch(`${baseUrl}/api/v1/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobSession.data.token}`,
      },
      body: JSON.stringify({ displayName: 'Боб Разработчик', bio: 'Тестирование этапа 2' }),
    });
    assert.equal(profileRes.status, 200);

    // Logout revokes session immediately
    await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobSession.data.token}` },
    });
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/profile`, {
          headers: { Authorization: `Bearer ${bobSession.data.token}` },
        })
      ).status,
      401,
    );

    // Password reset token flow
    const rawResetToken = generateOpaqueToken(24);
    await repository.createPasswordResetToken({
      userId: bobSession.data.user.id,
      tokenHash: hashOpaqueToken(rawResetToken),
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
    const resetRes = await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawResetToken, newPassword: 'NewBobPassword456' }),
    });
    assert.equal(resetRes.status, 200);

    // Token cannot be reused
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: rawResetToken, newPassword: 'AnotherPassword789' }),
        })
      ).status,
      400,
    );

    // Brute-force lockout after 5 wrong attempts
    for (let i = 0; i < 4; i++) {
      const fail = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bob@xqelon.test', password: 'wrong-password' }),
      });
      assert.equal(fail.status, 401);
    }
    const locked = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bob@xqelon.test', password: 'wrong-password' }),
    });
    assert.equal(locked.status, 429);
  });
});

function extractSetCookies(res: Response): Record<string, { value: string; raw: string }> {
  const headers = res.headers.getSetCookie();
  const parsed: Record<string, { value: string; raw: string }> = {};
  for (const raw of headers) {
    const firstPart = raw.split(';')[0] ?? '';
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = firstPart.slice(0, eqIndex).trim();
    const value = firstPart.slice(eqIndex + 1).trim();
    parsed[name] = { value, raw };
  }
  return parsed;
}

describe('HttpOnly Cookie Sessions, Refresh Rotation, CSRF & Production OWNER Guard', () => {
  it('persists auth via HttpOnly cookies, rotates refresh tokens, enforces CSRF, and clears cookies on logout', async () => {
    const started = await startTestServer({
      NODE_ENV: 'test',
      AUTH_RATE_LIMIT_MAX_ATTEMPTS: '100',
    });

    try {
      // 1. Register in browser cookie mode (no X-Auth-Transport header)
      const regRes = await fetch(`${started.baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XQELON-AI',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({
          email: 'cookie-user@xqelon.test',
          password: 'CookiePassword123',
          displayName: 'Куки Тест',
        }),
      });
      assert.equal(regRes.status, 201);

      // Secret tokens MUST NOT be returned in JSON body for browser clients
      const regBody = (await regRes.json()) as {
        data: { token?: string; refreshToken?: string; user: { email: string; role: string } };
      };
      assert.equal(regBody.data.token, undefined);
      assert.equal(regBody.data.refreshToken, undefined);
      assert.equal(regBody.data.user.role, 'USER');

      // HTTPS proxy context emits Secure; SameSite=None; Partitioned and HttpOnly on sid/rid
      const cookies1 = extractSetCookies(regRes);
      assert.ok(cookies1.xqelon_sid?.raw.includes('HttpOnly'));
      assert.ok(cookies1.xqelon_sid?.raw.includes('Secure'));
      assert.ok(cookies1.xqelon_sid?.raw.includes('SameSite=None'));
      assert.ok(cookies1.xqelon_sid?.raw.includes('Partitioned'));

      assert.ok(cookies1.xqelon_rid?.raw.includes('HttpOnly'));
      assert.ok(cookies1.xqelon_rid?.raw.includes('Path=/api/v1/auth'));
      assert.ok(cookies1.xqelon_rid?.raw.includes('Secure'));

      assert.ok(cookies1.xqelon_csrf);
      assert.equal(cookies1.xqelon_csrf.raw.includes('HttpOnly'), false);

      const cookieHeader1 = `xqelon_sid=${cookies1.xqelon_sid.value}; xqelon_csrf=${cookies1.xqelon_csrf.value}`;
      const authCookieHeader1 = `xqelon_sid=${cookies1.xqelon_sid.value}; xqelon_rid=${cookies1.xqelon_rid.value}; xqelon_csrf=${cookies1.xqelon_csrf.value}`;

      // 2. Simulate page reload: GET /auth/me with cookie only
      const meRes = await fetch(`${started.baseUrl}/api/v1/auth/me`, {
        headers: { Cookie: cookieHeader1 },
      });
      assert.equal(meRes.status, 200);
      const meBody = (await meRes.json()) as { data: { email: string } };
      assert.equal(meBody.data.email, 'cookie-user@xqelon.test');

      // 3. CSRF enforcement: reject missing X-Requested-With, bad X-CSRF-Token, and foreign Origin
      const noHeaderRes = await fetch(`${started.baseUrl}/api/v1/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader1,
        },
        body: JSON.stringify({ title: 'Should Fail' }),
      });
      assert.equal(noHeaderRes.status, 403);

      const badCsrfRes = await fetch(`${started.baseUrl}/api/v1/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader1,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': 'wrong-csrf-token',
        },
        body: JSON.stringify({ title: 'Should Fail' }),
      });
      assert.equal(badCsrfRes.status, 403);

      const badOriginRes = await fetch(`${started.baseUrl}/api/v1/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          Cookie: cookieHeader1,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': cookies1.xqelon_csrf.value,
        },
        body: JSON.stringify({ title: 'Should Fail' }),
      });
      assert.equal(badOriginRes.status, 403);

      // 4. Valid CSRF-protected mutation succeeds
      const createConvRes = await fetch(`${started.baseUrl}/api/v1/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: started.baseUrl,
          Cookie: cookieHeader1,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': cookies1.xqelon_csrf.value,
        },
        body: JSON.stringify({ title: 'Защищённый чат' }),
      });
      assert.equal(createConvRes.status, 201);

      // 5. Rotate session via /auth/refresh
      const refreshRes = await fetch(`${started.baseUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: started.baseUrl,
          Cookie: authCookieHeader1,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': cookies1.xqelon_csrf.value,
        },
      });
      assert.equal(refreshRes.status, 200);
      const cookies2 = extractSetCookies(refreshRes);
      assert.ok(cookies2.xqelon_sid?.value && cookies2.xqelon_sid.value !== cookies1.xqelon_sid.value);
      assert.ok(cookies2.xqelon_rid?.value && cookies2.xqelon_rid.value !== cookies1.xqelon_rid.value);

      // Old access token and old refresh token MUST be rejected after rotation
      const oldMeRes = await fetch(`${started.baseUrl}/api/v1/auth/me`, {
        headers: { Cookie: cookieHeader1 },
      });
      assert.equal(oldMeRes.status, 401);

      const reuseRefreshRes = await fetch(`${started.baseUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: started.baseUrl,
          Cookie: authCookieHeader1,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': cookies1.xqelon_csrf.value,
        },
      });
      assert.equal(reuseRefreshRes.status, 401);

      // 6. Logout using ONLY refresh cookie (simulating already-expired access cookie)
      const logoutRes = await fetch(`${started.baseUrl}/api/v1/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: started.baseUrl,
          Cookie: `xqelon_rid=${cookies2.xqelon_rid.value}; xqelon_csrf=${cookies2.xqelon_csrf.value}`,
          'X-Requested-With': 'XQELON-AI',
          'X-CSRF-Token': cookies2.xqelon_csrf.value,
        },
      });
      assert.equal(logoutRes.status, 200);
      const cleared = extractSetCookies(logoutRes);
      assert.ok(cleared.xqelon_sid?.raw.includes('Max-Age=0'));
      assert.ok(cleared.xqelon_rid?.raw.includes('Max-Age=0'));
      assert.ok(cleared.xqelon_csrf?.raw.includes('Max-Age=0'));

      // Rotated session is now revoked
      assert.equal(
        (
          await fetch(`${started.baseUrl}/api/v1/auth/me`, {
            headers: { Cookie: `xqelon_sid=${cookies2.xqelon_sid.value}` },
          })
        ).status,
        401,
      );
    } finally {
      await started.close();
    }
  });

  it('refuses unkeyed OWNER bootstrap in production mode', async () => {
    const started = await startTestServer({
      NODE_ENV: 'production',
      AUTH_RATE_LIMIT_MAX_ATTEMPTS: '100',
    });
    try {
      const statusRes = await fetch(`${started.baseUrl}/api/v1/auth/bootstrap-status`);
      assert.equal(statusRes.status, 200);
      const statusBody = (await statusRes.json()) as {
        data: { ownerExists: boolean; requiresSetupKey: boolean; setupKeyMissingInProduction: boolean };
      };
      assert.equal(statusBody.data.ownerExists, false);
      assert.equal(statusBody.data.requiresSetupKey, true);
      assert.equal(statusBody.data.setupKeyMissingInProduction, true);

      const res = await fetch(`${started.baseUrl}/api/v1/auth/bootstrap-owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'prod-owner@xqelon.test',
          password: 'OwnerPassword123',
          displayName: 'Владелец',
        }),
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, 'OWNER_SETUP_KEY_REQUIRED');
    } finally {
      await started.close();
    }
  });
});
