/**
 * Central Multi-AI Coordinator for XQELON AI (Stage 5).
 *
 * Strictly reuses the existing single IntelligentModelRouter (NO second router instance)
 * and keeps all external calls in mock_dry_run mode (forceMockMode = true).
 */

import type { ModelCapability } from '../../shared/model-router-types.ts';
import type {
  MultiAIRunDetailDTO,
  MultiAIRunStatus,
  MultiAISubtaskDTO,
} from '../../shared/multi-ai-types.ts';
import type { ModelRouterRepository } from '../../database/repositories/model-router-contracts.ts';
import type { MultiAIRepository } from '../../database/repositories/multi-ai-contracts.ts';
import { RoutingError, type IntelligentModelRouter } from '../router/intelligent-router.ts';
import type { SystemLogger } from '../../backend/logger.ts';
import { runBoundedParallel } from './parallel-runner.ts';
import { compareMultiAIResults } from './comparison-engine.ts';
import { verifyMultiAIResults } from './verification-engine.ts';
import { buildConflictsFromComparison } from './conflict-resolver.ts';
import { synthesizeMultiAIResults } from './result-synthesizer.ts';

export interface StartMultiAIRunInput {
  userId: string;
  title?: string;
  prompt: string;
  sourceAiTaskId?: string | null;
  maxConcurrency?: number;
  timeoutMs?: number;
  maxRetries?: number;
  preferredModels?: string[];
  requiredCapabilities?: ModelCapability[];
  /**
   * Optional explicit flag allowing a controlled demo contradiction across mock responses
   * so users/tests can inspect conflict detection, verification rejection, and escalation.
   */
  includeDemoContradiction?: boolean;
  /**
   * Optional per-subtask simulated mock failure mode for testing bounded retries & fallback.
   */
  simulateFailureOnModelId?: string | null;
  simulateFailureMode?: 'unavailable' | 'timeout' | 'error' | 'rate_limit';
  requestId?: string;
}

export interface MultiAICoordinatorOptions {
  repository: MultiAIRepository;
  intelligentRouter: IntelligentModelRouter;
  modelRouterRepository: ModelRouterRepository;
  logger?: SystemLogger;
  env?: NodeJS.ProcessEnv;
}

export interface PlannedSubtaskSpec {
  stepKey: string;
  orderIndex: number;
  roleLabel: string;
  title: string;
  description: string;
  requiredCapabilities: ModelCapability[];
  dependsOn: string[];
  preferredModelId?: string | null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function shouldUseCollectiveAI(prompt: string): {
  required: boolean;
  reason: string;
  strategy: 'parallel_independent' | 'phased_dag';
} {
  const lowered = prompt.toLowerCase();
  const isComplex =
    prompt.length >= 70 ||
    /(архитект|сравни|проверь|безопасн|аудит|план|систем|тест|api|postgres|multi|compare|verify|review)/iu.test(
      lowered,
    );
  const needsPhases = /(этап|потом|затем|после|phase|then|after|сначала)/iu.test(lowered);

  if (!isComplex) {
    return {
      required: false,
      reason: 'Запрос короткий/простой: обычно достаточно одной модели, но коллективный mock-разбор запущен по запросу.',
      strategy: 'parallel_independent',
    };
  }
  return {
    required: true,
    reason: 'Задача содержит архитектурные, аналитические или проверочные требования, полезно независимое сравнение нескольких участников.',
    strategy: needsPhases ? 'phased_dag' : 'parallel_independent',
  };
}

export function planMultiAISubtasks(params: {
  prompt: string;
  requiredCapabilities?: ModelCapability[];
  preferredModels?: string[];
  strategy: 'parallel_independent' | 'phased_dag';
}): PlannedSubtaskSpec[] {
  const caps: ModelCapability[] =
    params.requiredCapabilities && params.requiredCapabilities.length > 0
      ? params.requiredCapabilities
      : ['text', 'analysis'];
  const preferred = params.preferredModels ?? [];

  const specs: PlannedSubtaskSpec[] = [
    {
      stepKey: 'architecture_analyst',
      orderIndex: 0,
      roleLabel: 'Аналитик архитектуры',
      title: 'Независимый разбор требований и архитектуры',
      description: 'Структурирует требования, зависимости и риски задачи.',
      requiredCapabilities: caps,
      dependsOn: [],
      preferredModelId: preferred[0] ?? 'gemini-2.5-flash',
    },
    {
      stepKey: 'critical_reviewer',
      orderIndex: 1,
      roleLabel: 'Критический рецензент',
      title: 'Поиск пробелов, рисков и краевых случаев',
      description: 'Проверяет слабые места и скрытые ограничения.',
      requiredCapabilities: caps,
      dependsOn: [],
      preferredModelId: preferred[1] ?? 'openai-responses-general',
    },
    {
      stepKey: 'security_verifier',
      orderIndex: 2,
      roleLabel: 'Эксперт по безопасности',
      title: 'Проверка безопасности и ограничений',
      description: 'Оценивает права доступа, валидацию, лимиты и отказ от платных вызовов.',
      requiredCapabilities: caps.includes('coding') ? ['coding', 'analysis'] : caps,
      dependsOn: params.strategy === 'phased_dag' ? ['architecture_analyst'] : [],
      preferredModelId: preferred[2] ?? 'anthropic-messages-general',
    },
  ];

  return specs;
}

function buildWaves(subtasks: ReadonlyArray<MultiAISubtaskDTO>): MultiAISubtaskDTO[][] {
  const remaining = new Map(subtasks.map((s) => [s.stepKey, s]));
  const completedKeys = new Set<string>();
  const waves: MultiAISubtaskDTO[][] = [];

  while (remaining.size > 0) {
    const wave: MultiAISubtaskDTO[] = [];
    for (const s of remaining.values()) {
      if (s.dependsOn.every((dep) => completedKeys.has(dep) || !subtasks.some((x) => x.stepKey === dep))) {
        wave.push(s);
      }
    }
    if (wave.length === 0) {
      // Defensive cycle break
      wave.push(...remaining.values());
    }
    waves.push(wave);
    for (const s of wave) {
      remaining.delete(s.stepKey);
      completedKeys.add(s.stepKey);
    }
  }

  return waves;
}

function deriveRunTitle(prompt: string, provided?: string): string {
  if (provided?.trim()) return provided.trim().slice(0, 120);
  const single = prompt.replace(/\s+/g, ' ').trim();
  return single.length > 64 ? `${single.slice(0, 61)}...` : single || 'Коллективная задача Multi-AI';
}

function buildHonestMockContent(params: {
  roleLabel: string;
  modelId: string;
  prompt: string;
  includeDemoContradiction?: boolean;
  stepKey: string;
  routerNote: string;
}): string {
  const promptExcerpt = params.prompt.replace(/\s+/g, ' ').trim().slice(0, 140);
  if (params.includeDemoContradiction) {
    if (params.stepKey === 'architecture_analyst') {
      return `[MOCK • ${params.roleLabel} • ${params.modelId}] Для задачи «${promptExcerpt}» рекомендуется использовать синхронный режим обработки и лимит 10 запросов в минуту. Включена строгая проверка входных данных и журналирование.`;
    }
    if (params.stepKey === 'critical_reviewer') {
      return `[MOCK • ${params.roleLabel} • ${params.modelId}] Для задачи «${promptExcerpt}» не рекомендуется использовать синхронный режим обработки и лимит 50 запросов в минуту. Включена строгая проверка входных данных и журналирование.`;
    }
  }
  return `[MOCK • ${params.roleLabel} • ${params.modelId}] Независимый тестовый разбор задачи «${promptExcerpt}». ${params.routerNote} Проверьте архитектуру, ограничения безопасности, лимиты запросов и обработку ошибок.`;
}

export class MultiAICoordinator {
  private readonly repository: MultiAIRepository;
  private readonly intelligentRouter: IntelligentModelRouter;
  private readonly modelRouterRepository: ModelRouterRepository;
  private readonly logger?: SystemLogger;
  private readonly env: NodeJS.ProcessEnv;
  private readonly activeAbortControllers = new Map<string, AbortController>();

  constructor(options: MultiAICoordinatorOptions) {
    this.repository = options.repository;
    this.intelligentRouter = options.intelligentRouter;
    this.modelRouterRepository = options.modelRouterRepository;
    this.logger = options.logger;
    this.env = options.env ?? process.env;
  }

  async cancelRun(runId: string, actorUserId: string, requestId?: string): Promise<MultiAIRunDetailDTO | null> {
    const existing = await this.repository.getRunById(runId);
    if (!existing) return null;

    const controller = this.activeAbortControllers.get(runId);
    if (controller) controller.abort(new Error('CANCELLED'));

    await this.repository.updateRunState(runId, {
      cancelRequested: true,
      status: 'cancelled',
      completedAt: new Date().toISOString(),
    });
    await this.repository.appendEvent({
      runId,
      eventType: 'multi_ai.cancelled',
      level: 'warn',
      message: 'Коллективный запуск Multi-AI отменён пользователем.',
      metadata: { actorUserId },
    });

    if (this.logger) {
      await this.logger.log({
        level: 'info',
        category: 'multi_ai.run_cancelled',
        message: 'Коллективная задача Multi-AI отменена.',
        requestId,
        userId: actorUserId,
        metadata: { runId },
      });
    }

    return this.repository.getRunById(runId);
  }

  async createAndExecuteRun(input: StartMultiAIRunInput): Promise<MultiAIRunDetailDTO> {
    const assessment = shouldUseCollectiveAI(input.prompt);
    const maxConcurrency = clamp(input.maxConcurrency ?? 2, 1, 4);
    const timeoutMs = clamp(input.timeoutMs ?? 10_000, 500, 60_000);
    const maxRetries = clamp(input.maxRetries ?? 1, 0, 2);

    const subtaskSpecs = planMultiAISubtasks({
      prompt: input.prompt,
      requiredCapabilities: input.requiredCapabilities,
      preferredModels: input.preferredModels,
      strategy: assessment.strategy,
    });

    const created = await this.repository.createRunWithSubtasks({
      userId: input.userId,
      sourceAiTaskId: input.sourceAiTaskId ?? null,
      title: deriveRunTitle(input.prompt, input.title),
      prompt: input.prompt.trim(),
      collectiveRequired: assessment.required,
      collectiveReason: assessment.reason,
      strategy: assessment.strategy,
      maxConcurrency,
      timeoutMs,
      maxRetries,
      subtasks: subtaskSpecs.map((s) => ({
        stepKey: s.stepKey,
        orderIndex: s.orderIndex,
        title: s.title,
        description: s.description,
        requiredCapabilities: s.requiredCapabilities,
        dependsOn: s.dependsOn,
        maxRetries,
        timeoutMs,
      })),
    });

    await this.repository.appendEvent({
      runId: created.id,
      eventType: 'multi_ai.planned',
      level: 'info',
      message: `Сформирован план Multi-AI: ${subtaskSpecs.length} подзадач, стратегия ${assessment.strategy}, maxConcurrency=${maxConcurrency}.`,
      metadata: {
        collectiveRequired: assessment.required,
        strategy: assessment.strategy,
        maxConcurrency,
      },
    });

    const abortController = new AbortController();
    this.activeAbortControllers.set(created.id, abortController);
    const roleByStepKey = new Map(subtaskSpecs.map((s) => [s.stepKey, s]));

    try {
      await this.repository.updateRunState(created.id, {
        status: 'running',
        startedAt: new Date().toISOString(),
      });

      const waves = buildWaves(created.subtasks);
      for (const wave of waves) {
        const latestBeforeWave = await this.repository.getRunById(created.id);
        if (latestBeforeWave?.cancelRequested || latestBeforeWave?.status === 'cancelled') {
          break;
        }

        await runBoundedParallel(
          wave.map((subtask) => {
            const spec = roleByStepKey.get(subtask.stepKey);
            return {
              id: subtask.id,
              timeoutMs: subtask.timeoutMs,
              maxRetries: subtask.maxRetries,
              execute: async ({ attempt, signal }) => {
                await this.repository.updateSubtaskState(subtask.id, {
                  status: 'running',
                  attemptCount: attempt,
                  startedAt: subtask.startedAt ?? new Date().toISOString(),
                });

                const [providers, models, policy, usage] = await Promise.all([
                  this.modelRouterRepository.listProviders(this.env),
                  this.modelRouterRepository.listModels(),
                  this.modelRouterRepository.getUserPolicy(input.userId),
                  this.modelRouterRepository.getUsageSummary({ userId: input.userId }),
                ]);

                const preferredModelId = spec?.preferredModelId ?? null;
                const mockBehaviorsByModel =
                  input.simulateFailureOnModelId && input.simulateFailureMode
                    ? {
                        [input.simulateFailureOnModelId]: {
                          mode: input.simulateFailureMode,
                          delayMs: 10,
                        },
                      }
                    : undefined;

                const routed = await this.intelligentRouter.routeWithFallback(
                  {
                    userId: input.userId,
                    taskId: input.sourceAiTaskId ?? null,
                    prompt: `${subtask.title}: ${input.prompt}`,
                    requiredCapabilities: subtask.requiredCapabilities,
                    complexity: 'moderate',
                    isSafeToRetry: true,
                    preferredModelId,
                    // Stage 5 invariant: STRICTLY mock_dry_run, never call live/paid external APIs
                    forceMockMode: true,
                    signal,
                    mockBehaviorsByModel,
                  },
                  { providers, models, policy, usage },
                  {
                    onAttempt: async (routeAttempt, meta) => {
                      await this.modelRouterRepository.recordAudit({
                        userId: input.userId,
                        taskId: input.sourceAiTaskId ?? null,
                        selectedProviderId: routeAttempt.providerId,
                        selectedModelId: routeAttempt.modelId,
                        requestedCapabilities: subtask.requiredCapabilities,
                        complexity: 'moderate',
                        attemptOrder: routeAttempt.attemptOrder,
                        fallbackUsed: routeAttempt.attemptOrder > 1,
                        fallbackReason: routeAttempt.fallbackReason ?? null,
                        errorCode: routeAttempt.errorCode ?? null,
                        errorMessage: routeAttempt.errorMessage ?? null,
                        latencyMs: routeAttempt.latencyMs,
                        inputTokens: meta.inputTokens,
                        outputTokens: meta.outputTokens,
                        estimatedCostUsd: meta.costUsd,
                        isMock: true,
                        outcome: routeAttempt.outcome,
                      });
                      await this.modelRouterRepository.recordUsage({
                        userId: input.userId,
                        taskId: input.sourceAiTaskId ?? null,
                        providerId: routeAttempt.providerId,
                        modelId: routeAttempt.modelId,
                        inputTokens: meta.inputTokens,
                        outputTokens: meta.outputTokens,
                        estimatedCostUsd: meta.costUsd,
                        isMock: true,
                        outcome: routeAttempt.outcome,
                      });
                    },
                  },
                );

                const participant = await this.repository.createParticipant({
                  runId: created.id,
                  subtaskId: subtask.id,
                  roleLabel: spec?.roleLabel ?? 'Участник Multi-AI',
                  providerId: routed.selectedProviderId,
                  modelId: routed.selectedModelId,
                  fallbackUsed: routed.fallbackUsed,
                  selectionReason: routed.selectionReason,
                  status: 'completed',
                });

                const content = buildHonestMockContent({
                  roleLabel: spec?.roleLabel ?? 'Участник Multi-AI',
                  modelId: routed.selectedModelId,
                  prompt: input.prompt,
                  includeDemoContradiction: input.includeDemoContradiction,
                  stepKey: subtask.stepKey,
                  routerNote: routed.content,
                });

                await this.repository.createModelResult({
                  runId: created.id,
                  subtaskId: subtask.id,
                  participantId: participant.id,
                  providerId: routed.selectedProviderId,
                  modelId: routed.selectedModelId,
                  content,
                  status: 'success',
                  isMock: true,
                  latencyMs: routed.latencyMs,
                  inputTokens: routed.tokenUsage?.inputTokens ?? null,
                  outputTokens: routed.tokenUsage?.outputTokens ?? null,
                  estimatedCostUsd: routed.estimatedCostUsd,
                  metadata: {
                    fallbackUsed: routed.fallbackUsed,
                    attempts: routed.attempts.length,
                    roleLabel: spec?.roleLabel ?? 'Участник Multi-AI',
                    executionMode: 'mock_dry_run',
                  },
                });

                await this.repository.updateSubtaskState(subtask.id, {
                  status: 'completed',
                  attemptCount: attempt,
                  completedAt: new Date().toISOString(),
                });

                await this.repository.appendEvent({
                  runId: created.id,
                  subtaskId: subtask.id,
                  participantId: participant.id,
                  eventType: 'subtask.completed',
                  level: 'info',
                  message: `Участник «${spec?.roleLabel ?? subtask.title}» (${routed.selectedModelId}, mock) завершил подзадачу${routed.fallbackUsed ? ' с fallback' : ''}.`,
                  metadata: {
                    providerId: routed.selectedProviderId,
                    modelId: routed.selectedModelId,
                    fallbackUsed: routed.fallbackUsed,
                    isMock: true,
                  },
                });
              },
            };
          }),
          {
            maxConcurrency,
            signal: abortController.signal,
            isCancelled: async () => {
              const latest = await this.repository.getRunById(created.id);
              return Boolean(latest?.cancelRequested || latest?.status === 'cancelled');
            },
            onProgress: async (outcome) => {
              if (outcome.status === 'failed' || outcome.status === 'cancelled') {
                const sub = wave.find((s) => s.id === outcome.id);
                await this.repository.updateSubtaskState(outcome.id, {
                  status: outcome.status === 'cancelled' ? 'cancelled' : 'failed',
                  attemptCount: outcome.attempts,
                  errorMessage: outcome.errorMessage ?? null,
                  completedAt: outcome.completedAt,
                });
                await this.repository.appendEvent({
                  runId: created.id,
                  subtaskId: outcome.id,
                  eventType: outcome.status === 'cancelled' ? 'subtask.cancelled' : 'subtask.failed',
                  level: outcome.status === 'cancelled' ? 'warn' : 'error',
                  message: `Подзадача «${sub?.title ?? outcome.id}» завершилась со статусом ${outcome.status}: ${outcome.errorMessage ?? ''}`.trim(),
                  metadata: {
                    errorCode: outcome.errorCode ?? null,
                    attempts: outcome.attempts,
                  },
                });
              }
            },
          },
        );
      }

      const afterRun = await this.repository.getRunById(created.id);
      if (!afterRun) throw new Error('Multi-AI run disappeared');

      if (afterRun.cancelRequested || afterRun.status === 'cancelled') {
        return afterRun;
      }

      // Comparison stage
      await this.repository.updateRunState(created.id, { status: 'comparing' });
      const comparisonData = compareMultiAIResults({
        runId: created.id,
        prompt: input.prompt,
        results: afterRun.results,
      });
      await this.repository.saveComparison(comparisonData);
      await this.repository.appendEvent({
        runId: created.id,
        eventType: 'multi_ai.compared',
        level: 'info',
        message: `Сравнение завершено: совпадений=${comparisonData.matchingClaims.length}, противоречий=${comparisonData.contradictions.length}, неполных=${comparisonData.incompleteResults.length}.`,
      });

      // Independent Verification stage
      await this.repository.updateRunState(created.id, { status: 'verifying' });
      const verificationsData = verifyMultiAIResults({
        runId: created.id,
        results: afterRun.results,
        comparison: comparisonData,
        expectedSubtaskCount: afterRun.subtasks.length,
      });
      await this.repository.saveVerifications(verificationsData);

      // Conflict Resolution tracking
      const conflictSpecs = buildConflictsFromComparison({
        runId: created.id,
        contradictions: comparisonData.contradictions,
      });
      const savedConflicts =
        conflictSpecs.length > 0 ? await this.repository.saveConflicts(conflictSpecs) : [];

      if (savedConflicts.length > 0) {
        await this.repository.appendEvent({
          runId: created.id,
          eventType: 'multi_ai.conflicts_detected',
          level: 'warn',
          message: `Зафиксировано противоречий: ${savedConflicts.length}. Неразрешённые конфликты переданы пользователю.`,
        });
      }

      // Synthesis stage
      await this.repository.updateRunState(created.id, { status: 'synthesizing' });
      const synthesisData = synthesizeMultiAIResults({
        runId: created.id,
        prompt: input.prompt,
        results: afterRun.results,
        comparison: comparisonData,
        verifications: verificationsData,
        conflicts: savedConflicts,
      });
      await this.repository.saveSynthesis(synthesisData);

      const completedSubtasks = afterRun.subtasks.filter((s) => s.status === 'completed').length;
      const failedSubtasks = afterRun.subtasks.filter((s) => s.status === 'failed').length;
      let finalStatus: MultiAIRunStatus = 'completed';
      if (completedSubtasks === 0 && failedSubtasks > 0) finalStatus = 'failed';
      else if (savedConflicts.length > 0) finalStatus = 'completed_with_conflicts';
      else if (failedSubtasks > 0) finalStatus = 'completed_partial';

      await this.repository.updateRunState(created.id, {
        status: finalStatus,
        completedAt: new Date().toISOString(),
        errorMessage:
          finalStatus === 'failed'
            ? afterRun.subtasks.find((s) => s.status === 'failed')?.errorMessage ?? 'Все подзадачи завершились ошибкой.'
            : null,
      });

      await this.repository.appendEvent({
        runId: created.id,
        eventType: `multi_ai.${finalStatus}`,
        level: finalStatus === 'failed' ? 'error' : savedConflicts.length > 0 ? 'warn' : 'info',
        message: synthesisData.summary,
      });

      if (this.logger) {
        await this.logger.log({
          level: finalStatus === 'failed' ? 'error' : 'info',
          category: 'multi_ai.run_finished',
          message: `Коллективная задача Multi-AI завершена (${finalStatus}, mock_dry_run).`,
          requestId: input.requestId,
          userId: input.userId,
          metadata: {
            runId: created.id,
            status: finalStatus,
            conflicts: savedConflicts.length,
            isMock: true,
          },
        });
      }

      const finalRun = await this.repository.getRunById(created.id);
      if (!finalRun) throw new Error('Final run missing');
      return finalRun;
    } catch (error) {
      const code = error instanceof RoutingError ? error.code : 'MULTI_AI_ERROR';
      const message = error instanceof Error ? error.message : String(error);
      await this.repository.updateRunState(created.id, {
        status: 'failed',
        errorMessage: `${code}: ${message}`,
        completedAt: new Date().toISOString(),
      });
      await this.repository.appendEvent({
        runId: created.id,
        eventType: 'multi_ai.failed',
        level: 'error',
        message: `Сбой Multi-AI Coordinator: ${message}`,
      });
      const failed = await this.repository.getRunById(created.id);
      if (!failed) throw error;
      return failed;
    } finally {
      this.activeAbortControllers.delete(created.id);
    }
  }
}
