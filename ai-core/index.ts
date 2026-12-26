/**
 * Entry point for the XQELON AI Core architectural foundation (HYBRID MULTI-AI).
 * Combines the future proprietary internal AI Core with official external AI provider APIs.
 */

import { APP_STAGE, APP_STAGE_LABEL } from '../shared/constants.ts';
import type { ArchitectureModuleDTO, ArchitectureOverviewDTO } from '../shared/types.ts';
import { ROUTING_STRATEGY_DESCRIPTIONS } from './orchestration/contracts.ts';
import { listProviderSummaries } from './providers/registry.ts';
import { AIModelRouter } from './router/model-router.ts';

export { AIModelRouter, CoreNotConnectedError } from './router/model-router.ts';
export { listProviderSummaries, PLANNED_PROVIDER_CATALOG } from './providers/registry.ts';
export { analyzeRequest } from './understanding/request-analyzer.ts';
export { buildExecutionPlan, computeExecutionWaves, CyclicPlanError } from './planner/task-planner.ts';
export { assessActionRisk, canAutoExecute } from './safety/approval-gate.ts';
export { InMemoryTaskQueue, type TaskQueue } from './execution/task-queue.ts';
export {
  executeWithRetryAndTimeout,
  StepTimeoutError,
  TaskCancelledError,
} from './execution/execution-engine.ts';
export { AIOrchestrator, buildTaskStatusSnapshot } from './orchestration/orchestrator.ts';
export {
  MODEL_CAPABILITY_CATALOG,
  supportsAllCapabilities,
  inferRequiredCapabilities,
} from './providers/capabilities.ts';
export {
  BaseMockOfficialAdapter,
  ProviderAdapterError,
  type OfficialProviderAdapter,
  type ExtendedModelDescriptor,
  type ExtendedProviderRequest,
  type ExtendedProviderResponse,
  type MockBehaviorConfig,
  type ProviderHealthCheckResult,
} from './providers/adapters/base-mock-adapter.ts';
export { GoogleGeminiAdapter } from './providers/adapters/google-gemini-adapter.ts';
export { OpenAIAdapter } from './providers/adapters/openai-adapter.ts';
export { AnthropicAdapter } from './providers/adapters/anthropic-adapter.ts';
export { CustomOfficialApiAdapter } from './providers/adapters/custom-official-adapter.ts';
export {
  IntelligentModelRouter,
  RoutingError,
  selectCandidateChain,
  type RouteRequestInput,
  type RoutingEvaluationContext,
} from './router/intelligent-router.ts';
export {
  MultiAICoordinator,
  shouldUseCollectiveAI,
  planMultiAISubtasks,
  type StartMultiAIRunInput,
  type MultiAICoordinatorOptions,
  type PlannedSubtaskSpec,
} from './multi-ai/coordinator.ts';
export { runBoundedParallel, type ParallelTaskItem, type ParallelTaskOutcome } from './multi-ai/parallel-runner.ts';
export { compareMultiAIResults } from './multi-ai/comparison-engine.ts';
export { verifyMultiAIResults } from './multi-ai/verification-engine.ts';
export {
  buildConflictsFromComparison,
  appendConflictResolutionHistory,
} from './multi-ai/conflict-resolver.ts';
export { synthesizeMultiAIResults } from './multi-ai/result-synthesizer.ts';
export {
  inspectMemorySafety,
  detectPromptInjection,
  isWorthPersisting,
  extractKeywords,
  computeContentHash,
  sanitizeMemoryTextForContext,
  formatUntrustedMemoryDataBlock,
} from './memory/privacy-guard.ts';
export { buildShortTermContext } from './memory/short-term-memory.ts';
export { searchMemoryEntries } from './memory/retrieval-engine.ts';
export { analyzeMemoryConsolidation } from './memory/consolidation-engine.ts';
export { MemorySystemService } from './memory/service.ts';

export const ARCHITECTURE_MODULES: ReadonlyArray<ArchitectureModuleDTO> = [
  {
    id: 'hybrid-core',
    name: 'Own AI Core (координатор)',
    layer: 'ai-core',
    status: 'active',
    targetStage: 3,
    summary:
      'Детерминированное ядро XQELON AI: анализ запросов, DAG-планировщик, оркестратор, очередь, таймауты, ретраи, checkpoint и подтверждение человека (без обученной LLM).',
    contractPath: 'ai-core/orchestration/orchestrator.ts',
  },
  {
    id: 'provider-adapters',
    name: 'AI Model Router и адаптеры',
    layer: 'providers',
    status: 'active',
    targetStage: 4,
    summary:
      'Единые адаптеры официальных API (Gemini, OpenAI, Anthropic, Custom), реестр 8 возможностей, выбор модели, fallback, лимиты и расходы. Реальные платные вызовы отключены (mock-режим).',
    contractPath: 'ai-core/router/intelligent-router.ts',
  },
  {
    id: 'orchestration',
    name: 'Multi-AI (коллективная работа)',
    layer: 'ai-core',
    status: 'active',
    targetStage: 5,
    summary:
      'Multi-AI Coordinator, параллельное выполнение с лимитом concurrency (1–4), сравнение, независимая верификация (без слепого доверия консенсусу), конфликты и синтез через единый IntelligentModelRouter (strictly mock_dry_run).',
    contractPath: 'ai-core/multi-ai/coordinator.ts',
  },
  {
    id: 'memory-system',
    name: 'Memory System',
    layer: 'memory',
    status: 'active',
    targetStage: 6,
    summary:
      'Многоуровневая память (Short-Term, Long-Term, Project Memory), поиск по ключевым словам и свежести (без embeddings/платных API), консолидация, обнаружение противоречий, приватность и защита от prompt injection.',
    contractPath: 'ai-core/memory/service.ts',
  },
  {
    id: 'ai-agents',
    name: 'AI Agents',
    layer: 'agents',
    status: 'planned',
    targetStage: 8,
    summary: 'Интерфейсы автономных агентов и инструментов с обязательным подтверждением действий.',
    contractPath: 'ai-core/agents/contracts.ts',
  },
  {
    id: 'postgresql-layer',
    name: 'Слой PostgreSQL и миграции',
    layer: 'database',
    status: 'active',
    targetStage: 2,
    summary:
      'Реальный драйвер pg, пул, миграции 001–009 (34 таблицы, включая расширенную memory_entries, memory_projects, memory_entry_history, memory_user_settings и memory_contradictions).',
    contractPath: 'database/migrations/009_stage6_memory_system.sql',
  },
  {
    id: 'security-layer',
    name: 'Аутентификация, RBAC и безопасность',
    layer: 'security',
    status: 'active',
    targetStage: 2,
    summary:
      'Хеширование scrypt, HttpOnly-сессии с refresh-ротацией, CSRF, роли USER/ADMIN/OWNER, Human Approval Gate, запрет платных вызовов по умолчанию и системные логи.',
    contractPath: 'security/auth.ts',
  },
];

export function buildArchitectureOverview(
  _router: AIModelRouter,
  env: NodeJS.ProcessEnv = process.env,
): ArchitectureOverviewDTO {
  return {
    stage: APP_STAGE,
    stageName: APP_STAGE_LABEL,
    architectureMode: 'hybrid_multi_ai',
    inferenceEnabled: false,
    modules: ARCHITECTURE_MODULES.map((m) => ({ ...m })),
    providers: listProviderSummaries(env),
    routingStrategies: ROUTING_STRATEGY_DESCRIPTIONS.map((s) => ({ ...s })),
  };
}
