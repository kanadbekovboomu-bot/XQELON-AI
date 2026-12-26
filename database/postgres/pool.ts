/**
 * PostgreSQL Pool factory, error sanitizer, connectivity and schema readiness checks.
 * Never opens eager connections on module import and never logs passwords or connection secrets.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import type { PostgresConfig } from '../config.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../migrations');

export const REQUIRED_STAGE2_TABLES = [
  'users',
  'user_profiles',
  'sessions',
  'password_reset_tokens',
  'conversations',
  'messages',
  'user_settings',
  'api_providers',
  'system_logs',
  'memory_entries',
  'ai_routing_audit',
  'schema_migrations',
  'ai_tasks',
  'ai_task_plans',
  'ai_task_subtasks',
  'ai_task_approvals',
  'ai_task_checkpoints',
  'ai_task_events',
  'ai_models',
  'ai_routing_policies',
  'ai_usage_records',
  'multi_ai_runs',
  'multi_ai_subtasks',
  'multi_ai_participants',
  'multi_ai_model_results',
  'multi_ai_comparisons',
  'multi_ai_verifications',
  'multi_ai_conflicts',
  'multi_ai_syntheses',
  'multi_ai_events',
  'memory_projects',
  'memory_entry_history',
  'memory_user_settings',
  'memory_contradictions',
] as const;

export interface PostgresErrorInfo {
  code: string;
  message: string;
}

export interface PostgresReadinessResult {
  connected: boolean;
  schemaReady: boolean;
  latencyMs: number;
  serverVersion?: string;
  tableCount?: number;
  expectedTableCount: number;
  missingTables: string[];
  appliedMigrations: string[];
  pendingMigrations: string[];
  errorCode?: string;
  errorMessage?: string;
}

declare global {
  var _xqelonPgPool: Pool | undefined;
  var _xqelonPgPoolKey: string | undefined;
  var _xqelonPgPassword: string | undefined;
}

function buildPoolKey(config: PostgresConfig): string {
  return `${config.host}:${config.port}/${config.database}?user=${config.user}&ssl=${config.ssl}&verify=${config.sslRejectUnauthorized}`;
}

export function redactSecretValues(text: string, secrets: Array<string | undefined>): string {
  let sanitized = text
    .replace(/postgres(?:ql)?:\/\/[^\s@]+@/gi, 'postgresql://***:***@')
    .replace(/prisma(?:\+postgres)?:\/\/[^\s"']+/gi, 'prisma://***');
  for (const secret of secrets) {
    if (secret && secret.length >= 2) {
      sanitized = sanitized.split(secret).join('***');
    }
  }
  return sanitized;
}

export function describePostgresError(
  error: unknown,
  config?: Pick<PostgresConfig, 'host' | 'port' | 'database' | 'password'>,
): PostgresErrorInfo {
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const safeMessage = redactSecretValues(rawMessage, [
    config?.password,
    global._xqelonPgPassword,
    process.env.DATABASE_URL,
    process.env.PG_PASSWORD,
  ]);
  const target = config ? `${config.host}:${config.port}/${config.database}` : 'PostgreSQL';

  switch (rawCode) {
    case 'ECONNREFUSED':
      return {
        code: rawCode,
        message: `Не удалось подключиться к ${target}: соединение отклонено. Проверьте, что сервер PostgreSQL запущен и принимает подключения на этом порту.`,
      };
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return {
        code: rawCode,
        message: `Не найден хост базы данных ${config?.host ?? ''}. Проверьте переменную PG_HOST и доступность сети.`,
      };
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return {
        code: rawCode,
        message: `Превышено время ожидания подключения к ${target}. Проверьте firewall, адрес PG_HOST и PG_PORT.`,
      };
    case '28P01':
      return {
        code: rawCode,
        message: 'Ошибка аутентификации PostgreSQL: неверное имя пользователя или пароль (PG_USER / PG_PASSWORD).',
      };
    case '28000':
      return {
        code: rawCode,
        message: 'PostgreSQL отклонил доступ для указанного пользователя (pg_hba.conf или права роли).',
      };
    case '3D000':
      return {
        code: rawCode,
        message: `База данных "${config?.database ?? ''}" не существует. Создайте её перед запуском миграций.`,
      };
    case '42P01':
      return {
        code: rawCode,
        message: 'Не найдены таблицы схемы XQELON AI. Выполните миграции командой: npm run db:migrate.',
      };
    case '57P03':
      return {
        code: rawCode,
        message: 'Сервер PostgreSQL ещё запускается или временно не принимает подключения.',
      };
    case '08001':
    case '08006':
      return {
        code: rawCode,
        message: `Соединение с PostgreSQL потеряно или не установлено (${target}).`,
      };
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return {
        code: rawCode,
        message: 'Ошибка проверки SSL-сертификата PostgreSQL. Проверьте PG_SSL и PG_SSL_REJECT_UNAUTHORIZED.',
      };
    default:
      if (/timeout/i.test(safeMessage)) {
        return {
          code: rawCode || 'TIMEOUT',
          message: `Превышено время ожидания ответа от ${target}.`,
        };
      }
      if (/does not support SSL/i.test(safeMessage)) {
        return {
          code: rawCode || 'SSL_NOT_SUPPORTED',
          message: 'Сервер PostgreSQL не поддерживает SSL. Для локального сервера установите PG_SSL=false.',
        };
      }
      return {
        code: rawCode || 'DB_ERROR',
        message: `Ошибка PostgreSQL: ${safeMessage}`,
      };
  }
}

export function createPostgresPool(config: PostgresConfig): Pool {
  const pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl ? { rejectUnauthorized: config.sslRejectUnauthorized } : false,
    max: config.maxPoolSize,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    idleTimeoutMillis: config.idleTimeoutMillis,
  });

  pool.on('error', (error) => {
    const described = describePostgresError(error, config);
    console.error(`[XQELON PostgreSQL] Idle client error (${described.code}): ${described.message}`);
  });

  return pool;
}

export function getOrCreatePostgresPool(config: PostgresConfig): Pool {
  const key = buildPoolKey(config);
  if (!global._xqelonPgPool || global._xqelonPgPoolKey !== key) {
    if (global._xqelonPgPool) {
      void global._xqelonPgPool.end().catch(() => {});
    }
    global._xqelonPgPool = createPostgresPool(config);
    global._xqelonPgPoolKey = key;
    global._xqelonPgPassword = config.password;
  }
  return global._xqelonPgPool;
}

export async function checkPostgresConnection(
  pool: Pool,
  config?: Pick<PostgresConfig, 'host' | 'port' | 'database' | 'password'>,
): Promise<{ ok: boolean; latencyMs: number; errorCode?: string; error?: string }> {
  const startedAt = Date.now();
  try {
    await pool.query('SELECT 1 AS ok');
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    const described = describePostgresError(error, config);
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      errorCode: described.code,
      error: described.message,
    };
  }
}

function listExpectedMigrationFiles(migrationsDir = DEFAULT_MIGRATIONS_DIR): string[] {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

export async function checkPostgresReadiness(
  pool: Pool,
  options: {
    config?: Pick<PostgresConfig, 'host' | 'port' | 'database' | 'password'>;
    migrationsDir?: string;
  } = {},
): Promise<PostgresReadinessResult> {
  const expectedMigrations = listExpectedMigrationFiles(options.migrationsDir);
  const conn = await checkPostgresConnection(pool, options.config);
  if (!conn.ok) {
    return {
      connected: false,
      schemaReady: false,
      latencyMs: conn.latencyMs,
      expectedTableCount: REQUIRED_STAGE2_TABLES.length,
      missingTables: [...REQUIRED_STAGE2_TABLES],
      appliedMigrations: [],
      pendingMigrations: expectedMigrations,
      errorCode: conn.errorCode,
      errorMessage: conn.error,
    };
  }

  try {
    const metaResult = await pool.query<{ server_version: string }>(
      "SELECT split_part(version(), ' ', 1) || ' ' || split_part(version(), ' ', 2) AS server_version",
    );
    const serverVersion = metaResult.rows[0]?.server_version;

    const tableResult = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_type = 'BASE TABLE'`,
    );
    const existingTables = new Set(tableResult.rows.map((row) => row.table_name));
    const missingTables = REQUIRED_STAGE2_TABLES.filter((name) => !existingTables.has(name));

    let appliedMigrations: string[] = [];
    if (existingTables.has('schema_migrations')) {
      const migResult = await pool.query<{ version: string }>(
        'SELECT version FROM schema_migrations ORDER BY version ASC',
      );
      appliedMigrations = migResult.rows.map((row) => row.version);
    }

    const appliedSet = new Set(appliedMigrations);
    const pendingMigrations = expectedMigrations.filter((file) => !appliedSet.has(file));
    const schemaReady = missingTables.length === 0 && pendingMigrations.length === 0;

    return {
      connected: true,
      schemaReady,
      latencyMs: conn.latencyMs,
      serverVersion,
      tableCount: existingTables.size,
      expectedTableCount: REQUIRED_STAGE2_TABLES.length,
      missingTables,
      appliedMigrations,
      pendingMigrations,
    };
  } catch (error) {
    const described = describePostgresError(error, options.config);
    return {
      connected: true,
      schemaReady: false,
      latencyMs: conn.latencyMs,
      expectedTableCount: REQUIRED_STAGE2_TABLES.length,
      missingTables: [],
      appliedMigrations: [],
      pendingMigrations: expectedMigrations,
      errorCode: described.code,
      errorMessage: described.message,
    };
  }
}

export async function closePostgresPool(): Promise<void> {
  if (global._xqelonPgPool) {
    const pool = global._xqelonPgPool;
    global._xqelonPgPool = undefined;
    global._xqelonPgPoolKey = undefined;
    global._xqelonPgPassword = undefined;
    await pool.end();
  }
}
