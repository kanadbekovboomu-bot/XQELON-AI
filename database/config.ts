/**
 * PostgreSQL connection configuration for XQELON AI.
 * Supports `DATABASE_URL` as the PRIMARY configuration method (including Prisma Postgres)
 * and discrete `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER`, `PG_PASSWORD` as fallback
 * for local/alternative setups.
 * Never logs, prints, or returns raw connection strings or passwords.
 */

import type { StorageMode } from '../shared/types.ts';

export type PostgresConfigSource = 'DATABASE_URL' | 'PG_VARS' | 'none';

export interface PostgresConfig {
  source: Exclude<PostgresConfigSource, 'none'>;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  sslRejectUnauthorized: boolean;
  maxPoolSize: number;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
}

export interface PostgresSafeSummary {
  source: PostgresConfig['source'];
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: boolean;
  sslRejectUnauthorized: boolean;
  maxPoolSize: number;
  connectionTimeoutMillis: number;
  passwordConfigured: boolean;
}

export interface PostgresStatus {
  engine: 'postgresql';
  source: PostgresConfigSource;
  configured: boolean;
  connected: boolean;
  ssl: boolean;
  mode: StorageMode;
  missingKeys: string[];
  validationErrors: string[];
}

export class DatabaseConfigurationError extends Error {
  readonly code = 'DATABASE_NOT_CONFIGURED';
  readonly missingKeys: string[];
  readonly validationErrors: string[];

  constructor(message: string, missingKeys: string[] = [], validationErrors: string[] = []) {
    super(message);
    this.name = 'DatabaseConfigurationError';
    this.missingKeys = missingKeys;
    this.validationErrors = validationErrors;
  }
}

function parseStrictInt(
  raw: string | undefined,
  keyName: string,
  fallback: number,
  min: number,
  max: number,
  errors: string[],
): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  if (!/^\d+$/.test(trimmed)) {
    errors.push(`${keyName} должен быть целым числом от ${min} до ${max}.`);
    return fallback;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    errors.push(`${keyName} должен быть в диапазоне ${min}..${max}.`);
    return fallback;
  }
  return parsed;
}

function parseOptionalBool(
  raw: string | undefined,
  keyName: string,
  fallback: boolean,
  errors: string[],
): boolean {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed) return fallback;
  if (trimmed === 'true' || trimmed === '1') return true;
  if (trimmed === 'false' || trimmed === '0') return false;
  errors.push(`${keyName} должен быть true или false.`);
  return fallback;
}

function isLoopbackHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower === 'host.docker.internal'
  );
}

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseDatabaseUrlConfig(
  rawUrl: string,
  env: NodeJS.ProcessEnv,
): { config: PostgresConfig | null; validationErrors: string[] } {
  const validationErrors: string[] = [];
  const trimmed = rawUrl.trim();

  if (trimmed.startsWith('prisma+postgres://') || trimmed.startsWith('prisma://')) {
    validationErrors.push(
      'Указана строка Prisma Accelerate (prisma+postgres:// / prisma://). Для официального драйвера pg требуется прямая строка подключения PostgreSQL (postgres:// или postgresql://) из раздела Direct Connection / Prisma Postgres.',
    );
    return { config: null, validationErrors };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    validationErrors.push('DATABASE_URL имеет некорректный формат URL (ожидается postgresql://...).');
    return { config: null, validationErrors };
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    validationErrors.push(
      `DATABASE_URL использует неподдерживаемый протокол "${parsed.protocol}". Ожидается postgres:// или postgresql://.`,
    );
    return { config: null, validationErrors };
  }

  const host = parsed.hostname?.trim() || '';
  const database = decodePart(parsed.pathname.replace(/^\/+/, '').trim());
  const user = decodePart(parsed.username || '');
  const password = decodePart(parsed.password || '');

  if (!host) validationErrors.push('В DATABASE_URL не указан хост сервера PostgreSQL.');
  if (!database) validationErrors.push('В DATABASE_URL не указано имя базы данных.');
  if (!user) validationErrors.push('В DATABASE_URL не указано имя пользователя.');

  let port = 5432;
  if (parsed.port) {
    if (!/^\d+$/.test(parsed.port)) {
      validationErrors.push('В DATABASE_URL указан некорректный порт.');
    } else {
      const p = Number.parseInt(parsed.port, 10);
      if (p < 1 || p > 65535) {
        validationErrors.push('Порт в DATABASE_URL должен быть в диапазоне 1..65535.');
      } else {
        port = p;
      }
    }
  }

  const urlSslMode = parsed.searchParams.get('sslmode')?.trim().toLowerCase() ?? '';
  const urlSslParam = parsed.searchParams.get('ssl')?.trim().toLowerCase() ?? '';
  const defaultSsl = host ? !isLoopbackHost(host) : true;

  let inferredSsl = defaultSsl;
  if (urlSslMode === 'disable') {
    inferredSsl = false;
  } else if (
    urlSslMode === 'require' ||
    urlSslMode === 'verify-full' ||
    urlSslMode === 'verify-ca' ||
    urlSslMode === 'prefer' ||
    urlSslMode === 'allow'
  ) {
    inferredSsl = true;
  } else if (urlSslParam === 'true' || urlSslParam === '1') {
    inferredSsl = true;
  } else if (urlSslParam === 'false' || urlSslParam === '0') {
    inferredSsl = false;
  }

  const ssl = parseOptionalBool(env.PG_SSL, 'PG_SSL', inferredSsl, validationErrors);
  const sslRejectUnauthorized = parseOptionalBool(
    env.PG_SSL_REJECT_UNAUTHORIZED,
    'PG_SSL_REJECT_UNAUTHORIZED',
    true,
    validationErrors,
  );

  const urlPoolMax = parsed.searchParams.get('connection_limit') ?? undefined;
  const maxPoolSize = parseStrictInt(
    env.PG_POOL_MAX ?? urlPoolMax,
    'PG_POOL_MAX',
    10,
    1,
    100,
    validationErrors,
  );

  const urlConnectTimeoutSec = parsed.searchParams.get('connect_timeout');
  const fallbackTimeoutMs =
    urlConnectTimeoutSec && /^\d+$/.test(urlConnectTimeoutSec)
      ? Math.min(Math.max(Number.parseInt(urlConnectTimeoutSec, 10) * 1000, 1000), 60_000)
      : 10_000;
  const connectionTimeoutMillis = parseStrictInt(
    env.PG_CONNECTION_TIMEOUT_MS,
    'PG_CONNECTION_TIMEOUT_MS',
    fallbackTimeoutMs,
    1000,
    60_000,
    validationErrors,
  );

  const idleTimeoutMillis = parseStrictInt(
    env.PG_IDLE_TIMEOUT_MS,
    'PG_IDLE_TIMEOUT_MS',
    30_000,
    1000,
    300_000,
    validationErrors,
  );

  if (validationErrors.length > 0) {
    return { config: null, validationErrors };
  }

  return {
    config: {
      source: 'DATABASE_URL',
      host,
      port,
      database,
      user,
      password,
      ssl,
      sslRejectUnauthorized,
      maxPoolSize,
      connectionTimeoutMillis,
      idleTimeoutMillis,
    },
    validationErrors: [],
  };
}

export function sanitizePostgresConfigForLog(config: PostgresConfig): PostgresSafeSummary {
  return {
    source: config.source,
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    ssl: config.ssl,
    sslRejectUnauthorized: config.sslRejectUnauthorized,
    maxPoolSize: config.maxPoolSize,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    passwordConfigured: config.password.length > 0,
  };
}

export function readPostgresConfig(env: NodeJS.ProcessEnv = process.env): {
  config: PostgresConfig | null;
  status: PostgresStatus;
} {
  // 1. PRIMARY: DATABASE_URL (Prisma Postgres, Neon, Supabase, managed PostgreSQL, etc.)
  const rawDatabaseUrl = env.DATABASE_URL?.trim() ?? '';
  if (rawDatabaseUrl.length > 0) {
    const parsedUrl = parseDatabaseUrlConfig(rawDatabaseUrl, env);
    if (!parsedUrl.config) {
      return {
        config: null,
        status: {
          engine: 'postgresql',
          source: 'DATABASE_URL',
          configured: false,
          connected: false,
          ssl: false,
          mode: 'memory_until_pg_configured',
          missingKeys: [],
          validationErrors: parsedUrl.validationErrors,
        },
      };
    }

    return {
      config: parsedUrl.config,
      status: {
        engine: 'postgresql',
        source: 'DATABASE_URL',
        configured: true,
        connected: false,
        ssl: parsedUrl.config.ssl,
        mode: 'postgresql',
        missingKeys: [],
        validationErrors: [],
      },
    };
  }

  // 2. ALTERNATIVE / LOCAL: Discrete PG_* variables
  const host = env.PG_HOST?.trim() || '';
  const database = env.PG_DATABASE?.trim() || '';
  const user = env.PG_USER?.trim() || '';
  const password = env.PG_PASSWORD ?? '';

  const missingKeys: string[] = [];
  const validationErrors: string[] = [];

  if (!host) missingKeys.push('PG_HOST');
  if (!database) missingKeys.push('PG_DATABASE');
  if (!user) missingKeys.push('PG_USER');
  if (!password) missingKeys.push('PG_PASSWORD');

  const port = parseStrictInt(env.PG_PORT, 'PG_PORT', 5432, 1, 65535, validationErrors);
  const maxPoolSize = parseStrictInt(env.PG_POOL_MAX, 'PG_POOL_MAX', 10, 1, 100, validationErrors);
  const connectionTimeoutMillis = parseStrictInt(
    env.PG_CONNECTION_TIMEOUT_MS,
    'PG_CONNECTION_TIMEOUT_MS',
    10_000,
    1000,
    60_000,
    validationErrors,
  );
  const idleTimeoutMillis = parseStrictInt(
    env.PG_IDLE_TIMEOUT_MS,
    'PG_IDLE_TIMEOUT_MS',
    30_000,
    1000,
    300_000,
    validationErrors,
  );
  const defaultSsl = host ? !isLoopbackHost(host) : false;
  const ssl = parseOptionalBool(env.PG_SSL, 'PG_SSL', defaultSsl, validationErrors);
  const sslRejectUnauthorized = parseOptionalBool(
    env.PG_SSL_REJECT_UNAUTHORIZED,
    'PG_SSL_REJECT_UNAUTHORIZED',
    true,
    validationErrors,
  );

  if (missingKeys.length > 0 || validationErrors.length > 0) {
    return {
      config: null,
      status: {
        engine: 'postgresql',
        source: 'none',
        configured: false,
        connected: false,
        ssl: false,
        mode: 'memory_until_pg_configured',
        missingKeys: missingKeys.length === 4 ? ['DATABASE_URL', ...missingKeys] : missingKeys,
        validationErrors,
      },
    };
  }

  return {
    config: {
      source: 'PG_VARS',
      host,
      port,
      database,
      user,
      password,
      ssl,
      sslRejectUnauthorized,
      maxPoolSize,
      connectionTimeoutMillis,
      idleTimeoutMillis,
    },
    status: {
      engine: 'postgresql',
      source: 'PG_VARS',
      configured: true,
      connected: false,
      ssl,
      mode: 'postgresql',
      missingKeys: [],
      validationErrors: [],
    },
  };
}

/**
 * Throws DatabaseConfigurationError in production if PostgreSQL is not configured.
 * Prevents silent fallback to ephemeral in-memory storage in production.
 */
export function assertPostgresConfiguredForProduction(
  env: NodeJS.ProcessEnv = process.env,
): PostgresConfig | null {
  const { config, status } = readPostgresConfig(env);
  if (config) return config;

  if (env.NODE_ENV === 'production') {
    const parts: string[] = [];
    if (status.missingKeys.length > 0) {
      parts.push(`не задана переменная DATABASE_URL или полный набор PG_* (${status.missingKeys.join(', ')})`);
    }
    if (status.validationErrors.length > 0) {
      parts.push(`ошибки конфигурации: ${status.validationErrors.join(' ')}`);
    }
    throw new DatabaseConfigurationError(
      `В режиме production работа без PostgreSQL запрещена (${parts.join('; ')}).`,
      status.missingKeys,
      status.validationErrors,
    );
  }

  return null;
}
