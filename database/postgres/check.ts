/**
 * Standalone PostgreSQL connectivity and schema readiness checker.
 * Never prints passwords or secrets.
 * Usage: npm run db:check
 */

import 'dotenv/config';
import { readPostgresConfig, sanitizePostgresConfigForLog } from '../config.ts';
import {
  checkPostgresReadiness,
  closePostgresPool,
  getOrCreatePostgresPool,
} from './pool.ts';

async function main() {
  const { config, status } = readPostgresConfig(process.env);
  if (!config) {
    if (status.missingKeys.length > 0) {
      console.error(
        `[XQELON DB Check] PostgreSQL не настроен. Отсутствуют переменные: ${status.missingKeys.join(', ')}`,
      );
    }
    if (status.validationErrors.length > 0) {
      console.error(
        `[XQELON DB Check] Ошибки конфигурации: ${status.validationErrors.join(' ')}`,
      );
    }
    process.exitCode = 1;
    return;
  }

  const safeInfo = sanitizePostgresConfigForLog(config);
  const pool = getOrCreatePostgresPool(config);
  try {
    const readiness = await checkPostgresReadiness(pool, { config });
    if (!readiness.connected) {
      console.error(
        `[XQELON DB Check] Ошибка подключения (${readiness.errorCode ?? 'UNKNOWN'}): ${readiness.errorMessage}`,
      );
      console.error(
        `[XQELON DB Check] Параметры: ${safeInfo.host}:${safeInfo.port}/${safeInfo.database} (user=${safeInfo.user}, ssl=${safeInfo.ssl})`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `[XQELON DB Check] Подключено (${safeInfo.source}): ${safeInfo.host}:${safeInfo.port}/${safeInfo.database} (${readiness.latencyMs} мс, ssl=${safeInfo.ssl}${readiness.serverVersion ? `, ${readiness.serverVersion}` : ''})`,
    );
    if (readiness.tableCount !== undefined) {
      console.log(
        `[XQELON DB Check] Обнаружено таблиц в схеме public: ${readiness.tableCount} (ожидаемых системных таблиц: ${readiness.expectedTableCount}).`,
      );
    }

    if (readiness.missingTables.length > 0) {
      console.error(
        `[XQELON DB Check] Отсутствуют таблицы: ${readiness.missingTables.join(', ')}`,
      );
    }
    if (readiness.pendingMigrations.length > 0) {
      console.error(
        `[XQELON DB Check] Ожидают применения миграции: ${readiness.pendingMigrations.join(', ')}. Выполните: npm run db:migrate`,
      );
    }
    if (!readiness.schemaReady) {
      if (readiness.errorMessage) {
        console.error(`[XQELON DB Check] Ошибка проверки схемы: ${readiness.errorMessage}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(
      `[XQELON DB Check] Схема готова. Применено миграций: ${readiness.appliedMigrations.length}.`,
    );
  } finally {
    await closePostgresPool();
  }
}

main().catch((err) => {
  console.error('[XQELON DB Check] Ошибка:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
