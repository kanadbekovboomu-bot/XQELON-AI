/**
 * Express application factory for XQELON AI backend API (Stage 2).
 * Automatically selects PostgresWorkspaceRepository when PG_* env vars are configured,
 * otherwise uses MemoryWorkspaceRepository explicitly labeled as memory_until_pg_configured.
 */

import express from 'express';
import { API_BASE_PATH } from '../shared/constants.ts';
import {
  assertPostgresConfiguredForProduction,
  readPostgresConfig,
} from '../database/config.ts';
import { getOrCreatePostgresPool } from '../database/postgres/pool.ts';
import { PostgresWorkspaceRepository } from '../database/postgres/postgres-repository.ts';
import { PostgresAICoreRepository } from '../database/postgres/postgres-ai-core-repository.ts';
import { PostgresModelRouterRepository } from '../database/postgres/postgres-model-router-repository.ts';
import { PostgresMultiAIRepository } from '../database/postgres/postgres-multi-ai-repository.ts';
import { PostgresMemoryRepository } from '../database/postgres/postgres-memory-repository.ts';
import { MemoryWorkspaceRepository } from '../database/repositories/memory-repository.ts';
import { MemoryAICoreRepository } from '../database/repositories/memory-ai-core-repository.ts';
import { MemoryModelRouterRepository } from '../database/repositories/memory-model-router-repository.ts';
import { MemoryMultiAIRepository } from '../database/repositories/memory-multi-ai-repository.ts';
import { InMemoryMemoryRepository } from '../database/repositories/memory-memory-repository.ts';
import type { WorkspaceRepository } from '../database/repositories/contracts.ts';
import type { AICoreRepository } from '../database/repositories/ai-core-contracts.ts';
import type { ModelRouterRepository } from '../database/repositories/model-router-contracts.ts';
import type { MultiAIRepository } from '../database/repositories/multi-ai-contracts.ts';
import type { MemoryRepository } from '../database/repositories/memory-contracts.ts';
import {
  AIModelRouter,
  AIOrchestrator,
  AnthropicAdapter,
  CustomOfficialApiAdapter,
  GoogleGeminiAdapter,
  IntelligentModelRouter,
  MemorySystemService,
  MultiAICoordinator,
  OpenAIAdapter,
} from '../ai-core/index.ts';
import { loadSecurityConfig } from '../security/env.ts';
import { createSessionAuthMiddleware } from '../security/auth.ts';
import {
  createCorsMiddleware,
  createCsrfProtectionMiddleware,
  createRateLimitMiddleware,
  requestIdMiddleware,
  securityHeadersMiddleware,
} from '../security/middleware.ts';
import { SystemLogger } from './logger.ts';
import { createHealthRouter } from './routes/health.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createProfileRouter } from './routes/profile.ts';
import { createAdminRouter } from './routes/admin.ts';
import { createConversationsRouter } from './routes/conversations.ts';
import { createSettingsRouter } from './routes/settings.ts';
import { createArchitectureRouter } from './routes/architecture.ts';
import { createAICoreRouter } from './routes/ai-core.ts';
import { createModelsRouter } from './routes/models.ts';
import { createMultiAIRouter } from './routes/multi-ai.ts';
import { createMemoryRouter } from './routes/memory.ts';
import { globalErrorHandler, notFoundHandler } from './errors.ts';

export interface BackendAppOptions {
  repository?: WorkspaceRepository;
  aiCoreRepository?: AICoreRepository;
  modelRouterRepository?: ModelRouterRepository;
  multiAiRepository?: MultiAIRepository;
  memoryRepository?: MemoryRepository;
  env?: NodeJS.ProcessEnv;
}

export function createBackendApiRouter(options: BackendAppOptions = {}) {
  const env = options.env ?? process.env;
  const securityConfig = loadSecurityConfig(env);
  const { config: rawPgConfig, status: dbStatus } = readPostgresConfig(env);

  let repository: WorkspaceRepository;
  let aiCoreRepository: AICoreRepository;
  let modelRouterRepository: ModelRouterRepository;
  let multiAiRepository: MultiAIRepository;
  let memoryRepository: MemoryRepository;
  if (options.repository) {
    repository = options.repository;
    aiCoreRepository = options.aiCoreRepository ?? new MemoryAICoreRepository();
    modelRouterRepository = options.modelRouterRepository ?? new MemoryModelRouterRepository();
    multiAiRepository = options.multiAiRepository ?? new MemoryMultiAIRepository();
    memoryRepository = options.memoryRepository ?? new InMemoryMemoryRepository();
  } else {
    // In production, missing or invalid PG_* configuration throws immediately
    // instead of silently falling back to ephemeral in-memory storage.
    const pgConfig = assertPostgresConfiguredForProduction(env) ?? rawPgConfig;
    if (pgConfig) {
      const pool = getOrCreatePostgresPool(pgConfig);
      repository = new PostgresWorkspaceRepository(pool);
      aiCoreRepository = options.aiCoreRepository ?? new PostgresAICoreRepository(pool);
      modelRouterRepository = options.modelRouterRepository ?? new PostgresModelRouterRepository(pool);
      multiAiRepository = options.multiAiRepository ?? new PostgresMultiAIRepository(pool);
      memoryRepository = options.memoryRepository ?? new PostgresMemoryRepository(pool);
    } else {
      repository = new MemoryWorkspaceRepository();
      aiCoreRepository = options.aiCoreRepository ?? new MemoryAICoreRepository();
      modelRouterRepository = options.modelRouterRepository ?? new MemoryModelRouterRepository();
      multiAiRepository = options.multiAiRepository ?? new MemoryMultiAIRepository();
      memoryRepository = options.memoryRepository ?? new InMemoryMemoryRepository();
      if (securityConfig.nodeEnv !== 'test') {
        const missingNote =
          dbStatus.missingKeys.length > 0
            ? `missing: ${dbStatus.missingKeys.join(', ')}`
            : dbStatus.validationErrors.join(' ');
        console.warn(
          `[XQELON DB] PostgreSQL не настроен (${missingNote}). В режиме ${securityConfig.nodeEnv} используется временный Memory-режим (данные не сохраняются после перезапуска). В production этот режим запрещён.`,
        );
      }
    }
  }

  const logger = new SystemLogger(repository);
  const aiRouter = new AIModelRouter();
  const intelligentRouter = new IntelligentModelRouter();
  const defaultAdapters = [
    new GoogleGeminiAdapter(),
    new OpenAIAdapter(),
    new AnthropicAdapter(),
    new CustomOfficialApiAdapter(),
  ];
  for (const adapter of defaultAdapters) {
    aiRouter.registerAdapter(adapter);
    intelligentRouter.registerAdapter(adapter);
  }
  const orchestrator = new AIOrchestrator({
    repository: aiCoreRepository,
    modelRouter: aiRouter,
    intelligentRouter,
    modelRouterRepository,
    logger,
    env,
  });
  const multiAiCoordinator = new MultiAICoordinator({
    repository: multiAiRepository,
    intelligentRouter,
    modelRouterRepository,
    logger,
    env,
  });
  const memoryService = new MemorySystemService({
    repository: memoryRepository,
    workspaceRepository: repository,
    logger,
  });
  const startedAtMs = Date.now();
  const requireSession = createSessionAuthMiddleware(repository);

  const api = express.Router();

  api.use(requestIdMiddleware);
  api.use(securityHeadersMiddleware);
  api.use(createCorsMiddleware(securityConfig));
  api.use(createRateLimitMiddleware(securityConfig));
  api.use(express.json({ limit: '256kb' }));
  api.use(createCsrfProtectionMiddleware(securityConfig));

  const healthRouter = createHealthRouter(
    dbStatus,
    repository,
    securityConfig,
    aiRouter,
    startedAtMs,
    {
      modelRouterRepository,
      env,
    },
  );
  api.use('/health', healthRouter);

  const v1 = express.Router();
  v1.use('/health', healthRouter);
  v1.use('/auth', createAuthRouter(repository, securityConfig, logger));
  v1.use('/architecture', createArchitectureRouter(aiRouter));

  // Protected routes strictly require valid authenticated session
  v1.use('/profile', requireSession, createProfileRouter(repository, logger));
  v1.use('/conversations', requireSession, createConversationsRouter(repository));
  v1.use('/settings', requireSession, createSettingsRouter(repository));
  v1.use('/admin', requireSession, createAdminRouter(repository, logger));
  v1.use(
    '/ai-core',
    requireSession,
    createAICoreRouter(orchestrator, aiCoreRepository, repository),
  );
  v1.use(
    '/models',
    requireSession,
    createModelsRouter(intelligentRouter, modelRouterRepository, logger, env),
  );
  v1.use(
    '/multi-ai',
    requireSession,
    createMultiAIRouter(multiAiCoordinator, multiAiRepository, aiCoreRepository),
  );
  v1.use(
    '/memory',
    requireSession,
    createMemoryRouter(memoryService, memoryRepository),
  );

  api.use('/v1', v1);
  api.use(notFoundHandler);
  api.use(globalErrorHandler);

  return {
    apiRouter: api,
    basePath: API_BASE_PATH,
    dbStatus,
    repository,
    aiCoreRepository,
    modelRouterRepository,
    multiAiRepository,
    memoryRepository,
    intelligentRouter,
    orchestrator,
    multiAiCoordinator,
    memoryService,
    securityConfig,
  };
}

export function createBackendApp(options: BackendAppOptions = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const { apiRouter } = createBackendApiRouter(options);
  app.use('/api', apiRouter);
  return app;
}
