/**
 * Transactional SQL migration runner for PostgreSQL.
 * Usage:
 *   npm run db:migrate
 *   npx tsx database/postgres/migrate.ts --status
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { readPostgresConfig, sanitizePostgresConfigForLog } from '../config.ts';
import {
  checkPostgresReadiness,
  closePostgresPool,
  describePostgresError,
  getOrCreatePostgresPool,
} from './pool.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const MIGRATIONS_DIR = path.resolve(__dirname, '../migrations');

export function listMigrationFiles(): string[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

export async function runMigrations(pool: Pool): Promise<{
  applied: string[];
  skipped: string[];
}> {
  const files = listMigrationFiles();
  const applied: string[] = [];
  const skipped: string[] = [];

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existingResult = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations',
  );
  const existing = new Set(existingResult.rows.map((row) => row.version));

  for (const fileName of files) {
    if (existing.has(fileName)) {
      skipped.push(fileName);
      continue;
    }

    const fullPath = path.resolve(MIGRATIONS_DIR, fileName);
    if (!fullPath.startsWith(MIGRATIONS_DIR + path.sep)) {
      throw new Error(`Unsafe migration path detected: ${fileName}`);
    }

    const sql = fs.readFileSync(fullPath, 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [fileName]);
      await client.query('COMMIT');
      applied.push(fileName);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return { applied, skipped };
}

async function main() {
  const statusOnly = process.argv.includes('--status');
  const { config, status } = readPostgresConfig(process.env);
  if (!config) {
    if (status.missingKeys.length > 0) {
      console.error(
        `[XQELON Migrate] PostgreSQL не настроен. Отсутствуют переменные: ${status.missingKeys.join(', ')}`,
      );
    }
    if (status.validationErrors.length > 0) {
      console.error(
        `[XQELON Migrate] Ошибки конфигурации: ${status.validationErrors.join(' ')}`,
      );
    }
    process.exitCode = 1;
    return;
  }

  const safeInfo = sanitizePostgresConfigForLog(config);
  const pool = getOrCreatePostgresPool(config);
  try {
    if (statusOnly) {
      const readiness = await checkPostgresReadiness(pool, { config });
      if (!readiness.connected) {
        console.error(
          `[XQELON Migrate] Нет подключения (${readiness.errorCode ?? 'UNKNOWN'}): ${readiness.errorMessage}`,
        );
        process.exitCode = 1;
        return;
      }
      console.log(
        `[XQELON Migrate] (${safeInfo.source}) ${safeInfo.host}:${safeInfo.port}/${safeInfo.database} — таблиц: ${readiness.tableCount ?? 0}/${readiness.expectedTableCount}, применено: ${readiness.appliedMigrations.length}, ожидает: ${readiness.pendingMigrations.length}`,
      );
      if (readiness.pendingMigrations.length > 0) {
        console.log('Ожидающие миграции:', readiness.pendingMigrations.join(', '));
      }
      return;
    }

    const result = await runMigrations(pool);
    console.log(
      `[XQELON Migrate] (${safeInfo.source}) База ${safeInfo.host}:${safeInfo.port}/${safeInfo.database} — применено: ${result.applied.length}, пропущено: ${result.skipped.length}`,
    );
    if (result.applied.length > 0) {
      console.log('Применённые миграции:', result.applied.join(', '));
    }

    const readiness = await checkPostgresReadiness(pool, { config });
    if (!readiness.schemaReady) {
      console.error(
        `[XQELON Migrate] Предупреждение: схема неполная. Отсутствуют таблицы: ${readiness.missingTables.join(', ') || 'нет'}.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `[XQELON Migrate] Проверка готовности схемы пройдена успешно (таблиц: ${readiness.tableCount ?? 0}).`,
      );
    }
  } catch (error) {
    const described = describePostgresError(error, config);
    console.error(`[XQELON Migrate] Ошибка (${described.code}): ${described.message}`);
    process.exitCode = 1;
  } finally {
    await closePostgresPool();
  }
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectExecution) {
  main().catch((err) => {
    console.error('[XQELON Migrate] Критическая ошибка:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
