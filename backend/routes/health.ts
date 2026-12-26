import { Router } from 'express';
import { APP_NAME, APP_STAGE, APP_STAGE_LABEL, API_VERSION } from '../../shared/constants.ts';
import type { HealthResponseDTO } from '../../shared/types.ts';
import type { PostgresStatus } from '../../database/config.ts';
import type {
  RepositoryHealthStatus,
  WorkspaceRepository,
} from '../../database/repositories/contracts.ts';
import type { ModelRouterRepository } from '../../database/repositories/model-router-contracts.ts';
import type { SecurityConfig } from '../../security/env.ts';
import type { AIModelRouter } from '../../ai-core/index.ts';

export interface HealthRouterOptions {
  modelRouterRepository?: ModelRouterRepository;
  env?: NodeJS.ProcessEnv;
}

export function createHealthRouter(
  dbStatus: PostgresStatus,
  repository: WorkspaceRepository,
  securityConfig: SecurityConfig,
  aiRouter: AIModelRouter,
  startedAtMs: number,
  options: HealthRouterOptions = {},
): Router {
  const router = Router();

  async function inspectDatabase(): Promise<{
    health: RepositoryHealthStatus;
    ownerBootstrapped: boolean;
  }> {
    let health: RepositoryHealthStatus = { connected: false };
    let ownerBootstrapped = false;

    try {
      if (repository.mode === 'postgresql' || dbStatus.configured) {
        health = await repository.checkHealth();
      }
      const canQueryOwner =
        repository.mode === 'memory_until_pg_configured' ||
        (health.connected && health.schemaReady !== false);
      if (canQueryOwner) {
        ownerBootstrapped = await repository.hasOwner();
      }
    } catch {
      health = {
        connected: false,
        schemaReady: false,
        errorCode: 'HEALTH_CHECK_FAILED',
        errorMessage: 'Не удалось выполнить проверку состояния базы данных.',
      };
    }

    return { health, ownerBootstrapped };
  }

  router.get('/', async (_req, res) => {
    const { health, ownerBootstrapped } = await inspectDatabase();
    const isDegraded =
      repository.mode === 'postgresql' &&
      (!health.connected || health.schemaReady === false);

    const registeredExternalAdapters = aiRouter.listRegisteredAdapters().length;
    const registeredAdapterModels = aiRouter.listRegisteredModels().length;
    let catalogProvidersCount: number | undefined;
    let catalogModelsCount: number | undefined;

    if (
      options.modelRouterRepository &&
      (repository.mode === 'memory_until_pg_configured' ||
        (health.connected && health.schemaReady !== false))
    ) {
      try {
        const [providers, models] = await Promise.all([
          options.modelRouterRepository.listProviders(options.env),
          options.modelRouterRepository.listModels(),
        ]);
        catalogProvidersCount = providers.length;
        catalogModelsCount = models.length;
      } catch {
        // Keep health endpoint resilient if catalog query transiently fails
      }
    }

    const payload: HealthResponseDTO = {
      status: isDegraded ? 'degraded' : 'ok',
      service: APP_NAME,
      stage: `Stage ${APP_STAGE}: ${APP_STAGE_LABEL}`,
      apiVersion: API_VERSION,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      database: {
        engine: dbStatus.engine,
        source: dbStatus.source,
        configured: dbStatus.configured || repository.mode === 'postgresql',
        connected: health.connected,
        ssl: dbStatus.ssl,
        mode: repository.mode,
        ...(health.schemaReady !== undefined ? { schemaReady: health.schemaReady } : {}),
        ...(health.latencyMs !== undefined ? { latencyMs: health.latencyMs } : {}),
        ...(health.serverVersion ? { serverVersion: health.serverVersion } : {}),
        ...(health.tableCount !== undefined ? { tableCount: health.tableCount } : {}),
        ...(health.expectedTableCount !== undefined
          ? { expectedTableCount: health.expectedTableCount }
          : {}),
        ...(dbStatus.missingKeys.length > 0 && repository.mode !== 'postgresql'
          ? { missingKeys: dbStatus.missingKeys }
          : {}),
        ...(dbStatus.validationErrors.length > 0 && repository.mode !== 'postgresql'
          ? { validationErrors: dbStatus.validationErrors }
          : {}),
        ...(health.missingTables && health.missingTables.length > 0
          ? { missingTables: health.missingTables }
          : {}),
        ...(health.pendingMigrations && health.pendingMigrations.length > 0
          ? { pendingMigrations: health.pendingMigrations }
          : {}),
        ...(health.errorCode ? { errorCode: health.errorCode } : {}),
        ...(health.errorMessage ? { errorMessage: health.errorMessage } : {}),
      },
      auth: {
        enabled: true,
        ownerBootstrapped,
        passwordRecoveryMailerConfigured: securityConfig.smtpConfigured,
      },
      aiCore: {
        architecture: 'hybrid_multi_ai',
        ready: true,
        inferenceEnabled: false,
        registeredProviders: registeredExternalAdapters,
        registeredModels: registeredAdapterModels,
        registeredExternalAdapters,
        registeredAdapterModels,
        ...(catalogProvidersCount !== undefined ? { catalogProvidersCount } : {}),
        ...(catalogModelsCount !== undefined ? { catalogModelsCount } : {}),
        stageNote:
          'Этап 6 (Memory System): активна многоуровневая память (Short-Term, Long-Term, Project Memory) с поиском по ключевым словам и свежести (без embeddings и платных API), контролем приватности и защитой от prompt injection. В памяти зарегистрированы 4 внешних mock-адаптера (5 моделей); каталог БД включает также xqelon-core (5 провайдеров / 6 моделей). Реальные платные вызовы отключены.',
      },
    };
    res.json(payload);
  });

  // Strict readiness endpoint for orchestrators and deployment verification.
  // Returns HTTP 200 ONLY when PostgreSQL is connected and all migrations/tables are ready.
  router.get('/ready', async (_req, res) => {
    if (repository.mode !== 'postgresql') {
      res.status(503).json({
        ready: false,
        engine: 'postgresql',
        source: dbStatus.source,
        mode: repository.mode,
        reason: 'PostgreSQL не настроен. Сервер работает во временном Memory-режиме.',
        missingKeys: dbStatus.missingKeys,
        validationErrors: dbStatus.validationErrors,
      });
      return;
    }

    const { health } = await inspectDatabase();
    if (!health.connected) {
      res.status(503).json({
        ready: false,
        engine: 'postgresql',
        source: dbStatus.source,
        mode: repository.mode,
        connected: false,
        schemaReady: false,
        errorCode: health.errorCode ?? 'DB_UNAVAILABLE',
        reason: health.errorMessage ?? 'Не удалось подключиться к PostgreSQL.',
      });
      return;
    }

    if (health.schemaReady === false) {
      res.status(503).json({
        ready: false,
        engine: 'postgresql',
        source: dbStatus.source,
        mode: repository.mode,
        connected: true,
        schemaReady: false,
        tableCount: health.tableCount ?? 0,
        expectedTableCount: health.expectedTableCount ?? null,
        missingTables: health.missingTables ?? [],
        pendingMigrations: health.pendingMigrations ?? [],
        reason: 'PostgreSQL подключён, но не все таблицы или миграции применены. Выполните npm run db:migrate.',
      });
      return;
    }

    res.json({
      ready: true,
      engine: 'postgresql',
      source: dbStatus.source,
      ssl: dbStatus.ssl,
      mode: repository.mode,
      connected: true,
      schemaReady: true,
      serverVersion: health.serverVersion ?? null,
      tableCount: health.tableCount ?? null,
      expectedTableCount: health.expectedTableCount ?? null,
      latencyMs: health.latencyMs ?? null,
    });
  });

  return router;
}
