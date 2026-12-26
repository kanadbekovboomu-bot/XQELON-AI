import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readPostgresConfig } from '../database/config.ts';
import { listMigrationFiles } from '../database/postgres/migrate.ts';
import { loadSecurityConfig } from '../security/env.ts';
import { generateOpaqueToken, hashOpaqueToken, hashPassword, verifyPassword } from '../security/crypto.ts';
import { LoginAttemptTracker } from '../security/auth.ts';
import { safeTokenEquals } from '../security/middleware.ts';
import { parseCookies, serializeCookie } from '../security/cookies.ts';
import fs from 'node:fs';
import path from 'node:path';

describe('security, crypto, and PostgreSQL config', () => {
  it('compares bearer tokens safely', () => {
    assert.equal(safeTokenEquals('abc-123', 'abc-123'), true);
    assert.equal(safeTokenEquals('abc-123', 'abc-124'), false);
    assert.equal(safeTokenEquals('short', 'much-longer-token'), false);
  });

  it('hashes and verifies passwords using scrypt', async () => {
    const hash = await hashPassword('StrongPass!2026');
    assert.ok(hash.startsWith('scrypt:'));
    assert.equal(hash.includes('StrongPass!2026'), false);
    assert.equal(await verifyPassword('StrongPass!2026', hash), true);
    assert.equal(await verifyPassword('WrongPass!2026', hash), false);
  });

  it('generates opaque tokens and hashes them deterministically with SHA-256', () => {
    const token = generateOpaqueToken(32);
    assert.ok(token.length >= 40);
    const hash1 = hashOpaqueToken(token);
    const hash2 = hashOpaqueToken(token);
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64);
    assert.notEqual(hash1, token);
  });

  it('locks out brute-force login attempts after threshold', () => {
    const tracker = new LoginAttemptTracker(3, 60_000);
    assert.equal(tracker.recordFailure('127.0.0.1', 'a@b.com').locked, false);
    assert.equal(tracker.recordFailure('127.0.0.1', 'a@b.com').locked, false);
    assert.equal(tracker.recordFailure('127.0.0.1', 'a@b.com').locked, true);
    assert.equal(tracker.checkBlocked('127.0.0.1', 'a@b.com').blocked, true);
    tracker.reset('127.0.0.1', 'a@b.com');
    assert.equal(tracker.checkBlocked('127.0.0.1', 'a@b.com').blocked, false);
  });

  it('loads PostgreSQL config cleanly only when all discrete vars exist', () => {
    const missing = readPostgresConfig({});
    assert.equal(missing.config, null);
    assert.equal(missing.status.configured, false);
    assert.equal(missing.status.mode, 'memory_until_pg_configured');

    const present = readPostgresConfig({
      PG_HOST: 'localhost',
      PG_PORT: '5432',
      PG_DATABASE: 'xqelon_ai',
      PG_USER: 'xqelon_app',
      PG_PASSWORD: 'local-only-test-password',
      PG_SSL: 'false',
    });
    assert.ok(present.config);
    assert.equal(present.status.configured, true);
    assert.equal(present.status.mode, 'postgresql');
  });

  it('includes all required Stage 2 PostgreSQL tables and migrations', () => {
    const files = listMigrationFiles();
    assert.ok(files.includes('001_initial_schema.sql'));
    assert.ok(files.includes('002_stage2_auth_and_platform.sql'));
    assert.ok(files.includes('003_session_refresh_and_csrf.sql'));

    const combinedSql = files
      .map((f) => fs.readFileSync(path.resolve('database/migrations', f), 'utf8'))
      .join('\n');

    for (const table of [
      'users',
      'user_profiles',
      'sessions',
      'conversations',
      'messages',
      'user_settings',
      'api_providers',
      'system_logs',
      'password_reset_tokens',
    ]) {
      assert.ok(
        combinedSql.includes(`CREATE TABLE IF NOT EXISTS ${table}`),
        `Missing table definition: ${table}`,
      );
    }
    assert.ok(combinedSql.includes('idx_users_single_owner'));
  });

  it('normalizes allowed origins and rate limits', () => {
    const cfg = loadSecurityConfig({
      NODE_ENV: 'development',
      ALLOWED_ORIGINS: 'https://example.com, invalid-origin',
      RATE_LIMIT_MAX_REQUESTS: '50',
      XQELON_OWNER_SETUP_KEY: 'owner-secret-key',
    });
    assert.ok(cfg.allowedOrigins.includes('https://example.com'));
    assert.ok(cfg.allowedOrigins.includes('http://localhost:3000'));
    assert.equal(cfg.allowedOrigins.includes('invalid-origin'), false);
    assert.equal(cfg.rateLimitMaxRequests, 50);
    assert.equal(cfg.ownerSetupKey, 'owner-secret-key');
  });

  it('parses and serializes HttpOnly/SameSite/Partitioned cookies safely', () => {
    const parsed = parseCookies('xqelon_sid=abc%20123; xqelon_csrf=xyz789; malformed');
    assert.equal(parsed.xqelon_sid, 'abc 123');
    assert.equal(parsed.xqelon_csrf, 'xyz789');

    const serializedHttps = serializeCookie('xqelon_sid', 'tok', {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
      partitioned: true,
      path: '/',
      maxAgeMs: 3_600_000,
    });
    assert.ok(serializedHttps.includes('HttpOnly'));
    assert.ok(serializedHttps.includes('SameSite=None'));
    assert.ok(serializedHttps.includes('Secure'));
    assert.ok(serializedHttps.includes('Partitioned'));
    assert.ok(serializedHttps.includes('Max-Age=3600'));
  });
});
