import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  assertPostgresConfiguredForProduction,
  DatabaseConfigurationError,
  readPostgresConfig,
  sanitizePostgresConfigForLog,
} from '../database/config.ts';
import { listMigrationFiles } from '../database/postgres/migrate.ts';
import {
  describePostgresError,
  redactSecretValues,
  REQUIRED_STAGE2_TABLES,
} from '../database/postgres/pool.ts';
import { createBackendApiRouter, createBackendApp } from '../backend/app.ts';

describe('PostgreSQL architecture, DATABASE_URL, migrations, error safety, and production guard', () => {
  it('contains all 9 ordered SQL migrations with required tables, keys, and constraints', () => {
    const files = listMigrationFiles();
    assert.deepEqual(files, [
      '001_initial_schema.sql',
      '002_stage2_auth_and_platform.sql',
      '003_session_refresh_and_csrf.sql',
      '004_stage2_integrity_hardening.sql',
      '005_stage3_ai_core_tasks.sql',
      '006_stage4_model_router.sql',
      '007_fix_internal_core_enabled.sql',
      '008_stage5_multi_ai.sql',
      '009_stage6_memory_system.sql',
    ]);

    const combinedSql = files
      .map((f) => fs.readFileSync(path.resolve('database/migrations', f), 'utf8'))
      .join('\n');

    for (const table of REQUIRED_STAGE2_TABLES) {
      assert.ok(
        combinedSql.includes(`CREATE TABLE IF NOT EXISTS ${table}`),
        `Missing required table: ${table}`,
      );
    }

    for (const token of [
      'idx_users_single_owner',
      'idx_users_email_lower',
      'idx_sessions_refresh_token_hash',
      'idx_sessions_refresh_expires_at',
      'chk_sessions_refresh_pair',
      'idx_sessions_active_lookup',
      'idx_messages_conv_user_created',
      'idx_password_reset_active',
      'REFERENCES users(id) ON DELETE CASCADE',
      'REFERENCES conversations(id) ON DELETE CASCADE',
    ]) {
      assert.ok(combinedSql.includes(token), `Missing schema invariant/index: ${token}`);
    }
  });

  it('parses DATABASE_URL as primary method with safe SSL defaults and prioritizes it over PG_*', () => {
    const remoteUrl = readPostgresConfig({
      DATABASE_URL: 'postgres://prisma_user:p%40ss%2Fword@db.prisma.io:5432/postgres?sslmode=require&connection_limit=5',
      PG_HOST: 'ignored-host',
      PG_DATABASE: 'ignored-db',
      PG_USER: 'ignored-user',
      PG_PASSWORD: 'ignored-password',
    });
    assert.ok(remoteUrl.config);
    assert.equal(remoteUrl.status.configured, true);
    assert.equal(remoteUrl.status.source, 'DATABASE_URL');
    assert.equal(remoteUrl.status.mode, 'postgresql');
    assert.equal(remoteUrl.config.source, 'DATABASE_URL');
    assert.equal(remoteUrl.config.host, 'db.prisma.io');
    assert.equal(remoteUrl.config.port, 5432);
    assert.equal(remoteUrl.config.database, 'postgres');
    assert.equal(remoteUrl.config.user, 'prisma_user');
    assert.equal(remoteUrl.config.password, 'p@ss/word');
    assert.equal(remoteUrl.config.ssl, true);
    assert.equal(remoteUrl.config.sslRejectUnauthorized, true);
    assert.equal(remoteUrl.config.maxPoolSize, 5);

    const safeSummary = JSON.stringify(sanitizePostgresConfigForLog(remoteUrl.config));
    assert.equal(safeSummary.includes('p@ss/word'), false);
    assert.equal(safeSummary.includes('DATABASE_URL":"postgres'), false);
    assert.ok(safeSummary.includes('"source":"DATABASE_URL"'));
    assert.ok(safeSummary.includes('"passwordConfigured":true'));

    // Remote host without explicit sslmode still enables SSL by default
    const implicitSsl = readPostgresConfig({
      DATABASE_URL: 'postgresql://user:secret@example-db.cloud:5432/appdb',
    });
    assert.ok(implicitSsl.config);
    assert.equal(implicitSsl.config.ssl, true);

    // Loopback URL disables SSL by default
    const localUrl = readPostgresConfig({
      DATABASE_URL: 'postgresql://user:secret@localhost:5432/appdb',
    });
    assert.ok(localUrl.config);
    assert.equal(localUrl.config.ssl, false);
  });

  it('rejects Prisma Accelerate URLs and malformed DATABASE_URL values clearly', () => {
    const accelerate = readPostgresConfig({
      DATABASE_URL: 'prisma+postgres://accelerate.prisma-data.net/?api_key=redacted',
    });
    assert.equal(accelerate.config, null);
    assert.equal(accelerate.status.configured, false);
    assert.ok(accelerate.status.validationErrors[0]?.includes('Prisma Accelerate'));

    const invalid = readPostgresConfig({
      DATABASE_URL: 'mysql://user:pass@host:3306/db',
    });
    assert.equal(invalid.config, null);
    assert.ok(invalid.status.validationErrors[0]?.includes('неподдерживаемый протокол'));
  });

  it('validates discrete PG_* env vars strictly and never exposes passwords in log summaries', () => {
    const invalid = readPostgresConfig({
      PG_HOST: 'localhost',
      PG_PORT: 'not-a-port',
      PG_DATABASE: 'xqelon_ai',
      PG_USER: 'xqelon_app',
      PG_PASSWORD: 'super-secret-password',
      PG_SSL: 'maybe',
      PG_POOL_MAX: '999',
    });
    assert.equal(invalid.config, null);
    assert.equal(invalid.status.configured, false);
    assert.ok(invalid.status.validationErrors.length >= 3);

    const valid = readPostgresConfig({
      PG_HOST: 'db.internal',
      PG_PORT: '5432',
      PG_DATABASE: 'xqelon_ai',
      PG_USER: 'xqelon_app',
      PG_PASSWORD: 'super-secret-password',
      PG_SSL: 'true',
      PG_SSL_REJECT_UNAUTHORIZED: 'true',
    });
    assert.ok(valid.config);
    assert.equal(valid.status.configured, true);
    assert.equal(valid.status.source, 'PG_VARS');
    assert.equal(valid.status.mode, 'postgresql');

    const safeSummary = JSON.stringify(sanitizePostgresConfigForLog(valid.config));
    assert.equal(safeSummary.includes('super-secret-password'), false);
    assert.ok(safeSummary.includes('"passwordConfigured":true'));
  });

  it('redacts passwords, PostgreSQL URLs, and translates error codes into clear Russian messages', () => {
    const redacted = redactSecretValues(
      'connect failed for postgresql://xqelon:my-pass-123@host:5432/db prisma+postgres://accel/?api_key=abc password=my-pass-123',
      ['my-pass-123'],
    );
    assert.equal(redacted.includes('my-pass-123'), false);
    assert.equal(redacted.includes('api_key=abc'), false);

    const connRefused = describePostgresError(
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
      { host: '127.0.0.1', port: 5432, database: 'xqelon_ai', password: 'secret' },
    );
    assert.equal(connRefused.code, 'ECONNREFUSED');
    assert.ok(connRefused.message.includes('соединение отклонено'));

    const authFailed = describePostgresError(
      Object.assign(new Error('password authentication failed for secret'), { code: '28P01' }),
      { host: '127.0.0.1', port: 5432, database: 'xqelon_ai', password: 'secret' },
    );
    assert.equal(authFailed.code, '28P01');
    assert.equal(authFailed.message.includes('secret'), false);
    assert.ok(authFailed.message.includes('аутентификации'));

    const missingDb = describePostgresError(
      Object.assign(new Error('database missing'), { code: '3D000' }),
      { host: '127.0.0.1', port: 5432, database: 'xqelon_ai', password: 'secret' },
    );
    assert.equal(missingDb.code, '3D000');
    assert.ok(missingDb.message.includes('не существует'));

    const missingTable = describePostgresError(
      Object.assign(new Error('relation "users" does not exist'), { code: '42P01' }),
    );
    assert.equal(missingTable.code, '42P01');
    assert.ok(missingTable.message.includes('npm run db:migrate'));
  });

  it('refuses silent fallback to Memory storage in production when DATABASE_URL and PG_* are missing', () => {
    assert.throws(
      () => assertPostgresConfiguredForProduction({ NODE_ENV: 'production' }),
      DatabaseConfigurationError,
    );

    assert.throws(
      () => createBackendApp({ env: { NODE_ENV: 'production' } }),
      (error: unknown) =>
        error instanceof DatabaseConfigurationError &&
        error.missingKeys.includes('DATABASE_URL') &&
        error.missingKeys.includes('PG_HOST'),
    );
  });

  it('selects PostgreSQL repository as primary engine for both DATABASE_URL and PG_*', () => {
    const byUrl = createBackendApiRouter({
      env: {
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://test:test-only@127.0.0.1:5432/xqelon_test?sslmode=disable',
      },
    });
    assert.equal(byUrl.repository.mode, 'postgresql');
    assert.equal(byUrl.dbStatus.source, 'DATABASE_URL');
    assert.equal(byUrl.dbStatus.configured, true);

    const byVars = createBackendApiRouter({
      env: {
        NODE_ENV: 'test',
        PG_HOST: '127.0.0.1',
        PG_PORT: '5432',
        PG_DATABASE: 'xqelon_test',
        PG_USER: 'xqelon_test',
        PG_PASSWORD: 'test-only-non-secret-value',
      },
    });
    assert.equal(byVars.repository.mode, 'postgresql');
    assert.equal(byVars.dbStatus.source, 'PG_VARS');
    assert.equal(byVars.dbStatus.configured, true);
  });

  it('returns 503 on GET /api/health/ready when PostgreSQL is not configured', async () => {
    const app = createBackendApp({ env: { NODE_ENV: 'test' } });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Bind failed');

    try {
      const readyRes = await fetch(`http://127.0.0.1:${address.port}/api/health/ready`);
      assert.equal(readyRes.status, 503);
      const body = (await readyRes.json()) as {
        ready: boolean;
        source: string;
        mode: string;
        missingKeys: string[];
      };
      assert.equal(body.ready, false);
      assert.equal(body.source, 'none');
      assert.equal(body.mode, 'memory_until_pg_configured');
      assert.ok(body.missingKeys.includes('DATABASE_URL'));
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
