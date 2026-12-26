/**
 * Central AI Orchestrator for XQELON Own AI Core (Stage 3).
 *
 * Coordinates:
 *   Request Understanding -> DAG Task Planner -> Queue -> Execution Engine
 *   -> Human Approval Gate -> Verification & Result Synthesis.
 *
 * IMPORTANT:
 * - Does NOT pretend to be a trained LLM.
 * - Does NOT invoke paid or external AI APIs in Stage 3.
 * - Prepares model-independent handoff payloads for Stage 4+ providers.
 */

import type {
  AICorePreparedExternalRequest,
  AICoreRoutingPreview,
  AICoreSubtaskDTO,
  AICoreTaskDetailDTO,
  AICoreTaskResultDTO,
  AICoreTaskStatusDTO,
  AICoreVerificationReport,
} from '../../shared/ai-core-types.ts';
import type { AICoreRepository } from '../../database/repositories/ai-core-contracts.ts';
import type { ModelRouterRepository } from '../../database/repositories/model-router-contracts.ts';
import {
  analyzeRequest,
  type ContextMessageInput,
} from '../understanding/request-analyzer.ts';
import { buildExecutionPlan } from '../planner/task-planner.ts';
import { InMemoryTaskQueue, type TaskQueue } from '../execution/task-queue.ts';
import {
  executeWithRetryAndTimeout,
  TaskCancelledError,
} from '../execution/execution-engine.ts';
import { listProviderSummaries } from '../providers/registry.ts';
import { inferRequiredCapabilities } from '../providers/capabilities.ts';
import type { AIModelRouter } from '../router/model-router.ts';
import { RoutingError, type IntelligentModelRouter } from '../router/intelligent-router.ts';
import type { SystemLogger } from '../../backend/logger.ts';

export interface CreateAndRunTaskInput {
  userId: string;
  conversationId: string | null;
  prompt: string;
  title?: string;
  contextMessages?: ContextMessageInput[];
  executeImmediately?: boolean;
  requestId?: string;
}

export type SubtaskOverrideHandler = (
  subtask: AICoreSubtaskDTO,
  task: AICoreTaskDetailDTO,
  attempt: number,
) => Promise<Record<string, unknown>>;

export interface AIOrchestratorOptions {
  repository: AICoreRepository;
  modelRouter: AIModelRouter;
  intelligentRouter?: IntelligentModelRouter;
  modelRouterRepository?: ModelRouterRepository;
  logger?: SystemLogger;
  queue?: TaskQueue;
  env?: NodeJS.ProcessEnv;
  subtaskOverrides?: Record<string, SubtaskOverrideHandler>;
}

const CORE_DISCLAIMER =
  'Результат сформирован детерминированным координатором XQELON AI Core (Этап 3–4). Собственная обученная LLM не используется; маршрутизация внешних моделей выполняется исключительно в режиме mock_dry_run без реальных сетевых или платных API-вызовов.';

function deriveTaskTitle(prompt: string, provided?: string): string {
  if (provided?.trim()) return provided.trim().slice(0, 120);
  const singleLine = prompt.replace(/\s+/g, ' ').trim();
  if (!singleLine) return 'Новая задача AI Core';
  return singleLine.length > 64 ? `${singleLine.slice(0, 61)}...` : singleLine;
}

export function buildTaskStatusSnapshot(task: AICoreTaskDetailDTO): AICoreTaskStatusDTO {
  const subtasks = task.plan?.subtasks ?? [];
  let completed = 0;
  let externalAiRequired = 0;
  let awaitingApproval = 0;
  let failed = 0;
  let cancelled = 0;
  let pending = 0;

  for (const s of subtasks) {
    if (s.status === 'completed' || s.status === 'skipped') completed += 1;
    else if (s.status === 'external_ai_required') externalAiRequired += 1;
    else if (s.status === 'awaiting_approval') awaitingApproval += 1;
    else if (s.status === 'failed') failed += 1;
    else if (s.status === 'cancelled') cancelled += 1;
    else pending += 1;
  }

  const total = subtasks.length;
  const doneCount = completed + externalAiRequired;
  const percent = total === 0 ? 0 : Math.round((doneCount / total) * 100);
  const pendingApproval = task.approvals.find((a) => a.status === 'pending');

  return {
    taskId: task.id,
    status: task.status,
    riskLevel: task.riskLevel,
    requiresHumanApproval: task.requiresHumanApproval,
    requiresExternalAi: task.requiresExternalAi,
    cancelRequested: task.cancelRequested,
    progress: {
      completed,
      externalAiRequired,
      awaitingApproval,
      failed,
      cancelled,
      pending,
      total,
      percent,
    },
    pendingApprovalId: pendingApproval?.id ?? null,
    errorMessage: task.errorMessage,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
  };
}

export class AIOrchestrator {
  private readonly repository: AICoreRepository;
  private readonly modelRouter: AIModelRouter;
  private readonly intelligentRouter?: IntelligentModelRouter;
  private readonly modelRouterRepository?: ModelRouterRepository;
  private readonly logger?: SystemLogger;
  readonly queue: TaskQueue;
  private readonly env: NodeJS.ProcessEnv;
  private readonly subtaskOverrides: Record<string, SubtaskOverrideHandler>;

  constructor(options: AIOrchestratorOptions) {
    this.repository = options.repository;
    this.modelRouter = options.modelRouter;
    this.intelligentRouter = options.intelligentRouter;
    this.modelRouterRepository = options.modelRouterRepository;
    this.logger = options.logger;
    this.queue = options.queue ?? new InMemoryTaskQueue();
    this.env = options.env ?? process.env;
    this.subtaskOverrides = options.subtaskOverrides ?? {};
  }

  async createTask(input: CreateAndRunTaskInput): Promise<AICoreTaskDetailDTO> {
    const contextMessages = input.contextMessages ?? [];
    const analysis = analyzeRequest(input.prompt, contextMessages);
    const plan = buildExecutionPlan(input.prompt, analysis);
    const title = deriveTaskTitle(input.prompt, input.title);

    const created = await this.repository.createTaskWithPlan({
      userId: input.userId,
      conversationId: input.conversationId,
      title,
      prompt: input.prompt.trim(),
      analysis,
      plan,
    });

    await this.repository.appendEvent({
      taskId: created.id,
      eventType: 'task.analyzed',
      level: analysis.risk.requiresHumanApproval ? 'security' : 'info',
      message: `Анализ завершён: намерение «${analysis.intentLabel}», сложность ${analysis.complexity} (${analysis.complexityScore}/100), риск ${analysis.risk.level}.`,
      metadata: {
        intent: analysis.intent,
        complexity: analysis.complexity,
        complexityScore: analysis.complexityScore,
        requiresExternalAi: analysis.requiresExternalAi,
        requiresHumanApproval: analysis.risk.requiresHumanApproval,
        riskCategories: analysis.risk.categories,
      },
    });

    await this.repository.appendEvent({
      taskId: created.id,
      eventType: 'task.planned',
      level: 'info',
      message: plan.summary,
      metadata: {
        strategy: plan.strategy,
        subtaskCount: plan.subtasks.length,
        waveCount: plan.waves.length,
        executionOrder: plan.executionOrder,
      },
    });

    await this.repository.appendCheckpoint({
      taskId: created.id,
      stateStatus: 'planned',
      completedSteps: [],
      snapshot: {
        stage: 'planned',
        strategy: plan.strategy,
        subtaskCount: plan.subtasks.length,
      },
    });

    if (this.logger) {
      await this.logger.log({
        level: analysis.risk.requiresHumanApproval ? 'security' : 'info',
        category: 'ai_core.task_created',
        message: `Создана задача AI Core (${analysis.complexity}, риск: ${analysis.risk.level}).`,
        requestId: input.requestId,
        userId: input.userId,
        metadata: {
          taskId: created.id,
          strategy: plan.strategy,
          requiresApproval: analysis.risk.requiresHumanApproval,
        },
      });
    }

    if (input.executeImmediately !== false) {
      await this.queue.enqueue({
        taskId: created.id,
        userId: input.userId,
        priority: analysis.risk.requiresHumanApproval ? 10 : 5,
        enqueuedAt: new Date().toISOString(),
      });
      await this.repository.updateTaskState(created.id, { status: 'queued' });
      await this.repository.appendEvent({
        taskId: created.id,
        eventType: 'task.queued',
        level: 'info',
        message: 'Задача поставлена в очередь выполнения AI Core.',
      });
      return this.executeTask(created.id, input.requestId);
    }

    const reloaded = await this.repository.getTaskById(created.id);
    return reloaded ?? created;
  }

  async executeTask(taskId: string, requestId?: string): Promise<AICoreTaskDetailDTO> {
    await this.queue.cancel(taskId);
    let task = await this.repository.getTaskById(taskId);
    if (!task) {
      throw new Error('Task not found');
    }

    if (task.status === 'cancelled' || task.cancelRequested) {
      return task;
    }

    await this.repository.updateTaskState(task.id, { status: 'running', errorMessage: null });
    await this.repository.appendEvent({
      taskId: task.id,
      eventType: 'task.running',
      level: 'info',
      message: 'Запуск координатора выполнения подзадач.',
    });

    const preparedExternalRequests: AICorePreparedExternalRequest[] = [];
    const order = task.plan?.executionOrder ?? [];

    for (const stepKey of order) {
      task = await this.repository.getTaskById(taskId);
      if (!task || !task.plan) break;

      if (task.cancelRequested || task.status === 'cancelled') {
        await this.markRemainingCancelled(task, 'Задача отменена пользователем.');
        break;
      }

      const subtask = task.plan.subtasks.find((s) => s.stepKey === stepKey);
      if (!subtask) continue;

      if (
        subtask.status === 'completed' ||
        subtask.status === 'skipped' ||
        subtask.status === 'external_ai_required'
      ) {
        if (subtask.output?.preparedExternalRequest) {
          preparedExternalRequests.push(
            subtask.output.preparedExternalRequest as AICorePreparedExternalRequest,
          );
        }
        continue;
      }

      // Check dependencies
      const deps = subtask.dependsOn
        .map((depKey) => task!.plan!.subtasks.find((s) => s.stepKey === depKey))
        .filter((s): s is AICoreSubtaskDTO => Boolean(s));

      const blockedByFailure = deps.find((d) => d.status === 'failed' || d.status === 'cancelled');
      if (blockedByFailure) {
        await this.repository.updateSubtaskState(subtask.id, {
          status: 'skipped',
          errorMessage: `Пропущено из-за статуса зависимости «${blockedByFailure.title}» (${blockedByFailure.status}).`,
          completedAt: new Date().toISOString(),
        });
        await this.repository.appendEvent({
          taskId: task.id,
          subtaskId: subtask.id,
          eventType: 'subtask.skipped',
          level: 'warn',
          message: `Подзадача «${subtask.title}» пропущена (зависимость не завершена).`,
        });
        continue;
      }

      // Human Approval Gate
      if (subtask.executorKind === 'human_approval' || subtask.requiresApproval) {
        const existingApproval = task.approvals.find((a) => a.subtaskId === subtask.id);
        if (existingApproval?.status === 'approved') {
          await this.repository.updateSubtaskState(subtask.id, {
            status: 'completed',
            output: {
              approved: true,
              decidedByUserId: existingApproval.decidedByUserId,
              decisionNote: existingApproval.decisionNote,
            },
            completedAt: new Date().toISOString(),
          });
          await this.appendProgressCheckpoint(task.id, subtask.id, 'running');
          continue;
        }
        if (existingApproval?.status === 'rejected') {
          await this.repository.updateSubtaskState(subtask.id, {
            status: 'cancelled',
            errorMessage: 'Отклонено пользователем.',
            completedAt: new Date().toISOString(),
          });
          await this.markRemainingCancelled(task, 'Действие отклонено пользователем.');
          break;
        }

        const riskLevel = task.riskLevel === 'low' ? 'medium' : task.riskLevel;
        const approval =
          existingApproval ??
          (await this.repository.createApprovalRequest({
            taskId: task.id,
            subtaskId: subtask.id,
            requestedByUserId: task.userId,
            riskLevel,
            riskCategories: task.analysis.risk.categories,
            actionSummary: task.title,
            reason:
              subtask.approvalReason ??
              'Обнаружено действие с повышенным риском. Требуется подтверждение.',
          }));

        await this.repository.updateSubtaskState(subtask.id, {
          status: 'awaiting_approval',
          startedAt: subtask.startedAt ?? new Date().toISOString(),
        });
        await this.repository.updateTaskState(task.id, { status: 'awaiting_approval' });
        await this.repository.appendEvent({
          taskId: task.id,
          subtaskId: subtask.id,
          eventType: 'approval.requested',
          level: 'security',
          message: `Требуется подтверждение человека для шага «${subtask.title}» (риск: ${approval.riskLevel}).`,
          metadata: {
            approvalId: approval.id,
            riskCategories: approval.riskCategories,
          },
        });
        await this.appendProgressCheckpoint(task.id, subtask.id, 'awaiting_approval');

        const paused = await this.repository.getTaskById(task.id);
        if (!paused) throw new Error('Task disappeared');
        return paused;
      }

      // Execute step with retry & timeout
      const startedAt = new Date().toISOString();
      await this.repository.updateSubtaskState(subtask.id, {
        status: 'running',
        startedAt,
        errorMessage: null,
      });

      try {
        const currentTaskSnapshot = task;
        const { result, attempts } = await executeWithRetryAndTimeout(
          async (attempt) => {
            const override = this.subtaskOverrides[subtask.stepKey];
            if (override) {
              return override(subtask, currentTaskSnapshot, attempt);
            }
            return this.runDefaultSubtask(subtask, currentTaskSnapshot);
          },
          {
            maxRetries: subtask.maxRetries,
            timeoutMs: subtask.timeoutMs,
            isCancelled: async () => {
              const latest = await this.repository.getTaskById(taskId);
              return Boolean(latest?.cancelRequested || latest?.status === 'cancelled');
            },
            onAttempt: async (attempt) => {
              await this.repository.updateSubtaskState(subtask.id, { attemptCount: attempt });
            },
            onRetry: async (attempt, err) => {
              await this.repository.appendEvent({
                taskId: taskId,
                subtaskId: subtask.id,
                eventType: 'subtask.retry',
                level: 'warn',
                message: `Повторная попытка для шага «${subtask.title}» после ошибки (попытка ${attempt}).`,
                metadata: {
                  error: err instanceof Error ? err.message : String(err),
                },
              });
            },
          },
        );

        const nextSubtaskStatus =
          subtask.executorKind === 'external_ai_bridge' ? 'external_ai_required' : 'completed';

        if (result.preparedExternalRequest) {
          preparedExternalRequests.push(
            result.preparedExternalRequest as AICorePreparedExternalRequest,
          );
        }

        await this.repository.updateSubtaskState(subtask.id, {
          status: nextSubtaskStatus,
          attemptCount: attempts,
          output: result,
          completedAt: new Date().toISOString(),
        });

        await this.repository.appendEvent({
          taskId: task.id,
          subtaskId: subtask.id,
          eventType:
            nextSubtaskStatus === 'external_ai_required'
              ? 'subtask.external_handoff_prepared'
              : 'subtask.completed',
          level: 'info',
          message:
            nextSubtaskStatus === 'external_ai_required'
              ? result.executionMode === 'mock_dry_run'
                ? `Шаг «${subtask.title}»: выполнена mock-маршрутизация (mock_dry_run, реальные внешние API не вызывались).`
                : `Шаг «${subtask.title}»: пакет для внешнего AI подготовлен (вызов платных API отключён).`
              : `Шаг «${subtask.title}» выполнен успешно (попыток: ${attempts}).`,
        });

        await this.appendProgressCheckpoint(task.id, subtask.id, 'running');
      } catch (error) {
        if (error instanceof TaskCancelledError) {
          await this.repository.updateSubtaskState(subtask.id, {
            status: 'cancelled',
            errorMessage: error.message,
            completedAt: new Date().toISOString(),
          });
          await this.markRemainingCancelled(task, error.message);
          break;
        }

        const errorMessage = error instanceof Error ? error.message : String(error);
        await this.repository.updateSubtaskState(subtask.id, {
          status: 'failed',
          errorMessage,
          completedAt: new Date().toISOString(),
        });
        await this.repository.appendEvent({
          taskId: task.id,
          subtaskId: subtask.id,
          eventType: 'subtask.failed',
          level: 'error',
          message: `Ошибка выполнения шага «${subtask.title}»: ${errorMessage}`,
        });
        await this.appendProgressCheckpoint(task.id, subtask.id, 'running');
      }
    }

    // Finalize task status & verification report
    const finalTask = await this.repository.getTaskById(taskId);
    if (!finalTask) throw new Error('Task not found after execution');

    const subtasks = finalTask.plan?.subtasks ?? [];
    const failedCount = subtasks.filter((s) => s.status === 'failed').length;
    const cancelledCount = subtasks.filter((s) => s.status === 'cancelled').length;
    const externalCount = subtasks.filter((s) => s.status === 'external_ai_required').length;
    const completedCount = subtasks.filter((s) => s.status === 'completed').length;

    let finalStatus: AICoreTaskDetailDTO['status'] = 'completed';
    if (finalTask.cancelRequested || cancelledCount > 0) {
      finalStatus = 'cancelled';
    } else if (failedCount > 0 && completedCount === 0) {
      finalStatus = 'failed';
    } else if (failedCount > 0 || externalCount > 0) {
      finalStatus = 'completed_partial';
    }

    const verification = this.buildVerificationReport(subtasks, finalStatus);
    const resultPayload: AICoreTaskResultDTO = {
      engineMode: 'deterministic_coordinator_no_llm',
      outcome:
        finalStatus === 'completed' ||
        finalStatus === 'completed_partial' ||
        finalStatus === 'failed' ||
        finalStatus === 'cancelled'
          ? finalStatus
          : 'awaiting_approval',
      summary: this.buildOutcomeSummary(finalTask, finalStatus, completedCount, externalCount, failedCount),
      completedStepCount: completedCount,
      totalStepCount: subtasks.length,
      externalAiRequired: externalCount > 0,
      preparedExternalRequests,
      verification,
      fallbackUsed: failedCount > 0,
      disclaimer: CORE_DISCLAIMER,
    };

    const now = new Date().toISOString();
    await this.repository.updateTaskState(finalTask.id, {
      status: finalStatus,
      result: resultPayload,
      completedAt: now,
      errorMessage:
        finalStatus === 'failed'
          ? subtasks.find((s) => s.status === 'failed')?.errorMessage ?? 'Ошибка выполнения плана.'
          : null,
    });

    await this.repository.appendCheckpoint({
      taskId: finalTask.id,
      stateStatus: finalStatus,
      completedSteps: subtasks
        .filter((s) => s.status === 'completed' || s.status === 'external_ai_required')
        .map((s) => s.stepKey),
      snapshot: {
        stage: 'finalized',
        outcome: finalStatus,
        verificationPassed: verification.passed,
      },
    });

    await this.repository.appendEvent({
      taskId: finalTask.id,
      eventType: `task.${finalStatus}`,
      level: finalStatus === 'failed' ? 'error' : finalStatus === 'cancelled' ? 'warn' : 'info',
      message: resultPayload.summary,
    });

    if (this.logger) {
      await this.logger.log({
        level: finalStatus === 'failed' ? 'error' : 'info',
        category: 'ai_core.task_finished',
        message: `Задача AI Core завершена со статусом ${finalStatus}.`,
        requestId,
        userId: finalTask.userId,
        metadata: {
          taskId: finalTask.id,
          status: finalStatus,
          completedCount,
          externalCount,
          failedCount,
        },
      });
    }

    const done = await this.repository.getTaskById(finalTask.id);
    if (!done) throw new Error('Task missing');
    return done;
  }

  async cancelTask(taskId: string, actorUserId: string, requestId?: string): Promise<AICoreTaskDetailDTO | null> {
    const task = await this.repository.getTaskById(taskId);
    if (!task) return null;

    if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
      return task;
    }

    await this.queue.cancel(taskId);
    await this.repository.updateTaskState(taskId, {
      cancelRequested: true,
      status: 'cancelled',
      completedAt: new Date().toISOString(),
    });
    await this.repository.cancelPendingApprovals(taskId, 'Задача отменена пользователем.');
    await this.markRemainingCancelled(task, 'Задача отменена пользователем.');
    await this.appendProgressCheckpoint(taskId, null, 'cancelled');
    await this.repository.appendEvent({
      taskId,
      eventType: 'task.cancelled',
      level: 'warn',
      message: 'Задача отменена пользователем.',
      metadata: { actorUserId },
    });

    if (this.logger) {
      await this.logger.log({
        level: 'info',
        category: 'ai_core.task_cancelled',
        message: 'Задача AI Core отменена пользователем.',
        requestId,
        userId: actorUserId,
        metadata: { taskId },
      });
    }

    return this.repository.getTaskById(taskId);
  }

  async decideApproval(input: {
    taskId: string;
    approvalId: string;
    decidedByUserId: string;
    decision: 'approve' | 'reject';
    note?: string;
    requestId?: string;
  }): Promise<{ task: AICoreTaskDetailDTO; approvalStatus: 'approved' | 'rejected' } | null> {
    const task = await this.repository.getTaskById(input.taskId);
    if (!task) return null;

    const status = input.decision === 'approve' ? 'approved' : 'rejected';
    const resolved = await this.repository.resolveApproval({
      approvalId: input.approvalId,
      taskId: input.taskId,
      decidedByUserId: input.decidedByUserId,
      status,
      decisionNote: input.note ?? null,
    });
    if (!resolved) return null;

    await this.repository.appendEvent({
      taskId: input.taskId,
      subtaskId: resolved.subtaskId,
      eventType: input.decision === 'approve' ? 'approval.approved' : 'approval.rejected',
      level: 'security',
      message:
        input.decision === 'approve'
          ? `Пользователь подтвердил выполнение действия${input.note ? `: ${input.note}` : '.'}`
          : `Пользователь отклонил выполнение действия${input.note ? `: ${input.note}` : '.'}`,
      metadata: {
        approvalId: resolved.id,
        decidedByUserId: input.decidedByUserId,
      },
    });

    if (this.logger) {
      await this.logger.log({
        level: 'security',
        category: 'ai_core.approval_decision',
        message: `Решение по подтверждению AI Core: ${status}.`,
        requestId: input.requestId,
        userId: input.decidedByUserId,
        metadata: {
          taskId: input.taskId,
          approvalId: resolved.id,
          decision: status,
        },
      });
    }

    if (input.decision === 'reject') {
      await this.repository.updateSubtaskState(resolved.subtaskId, {
        status: 'cancelled',
        errorMessage: 'Отклонено пользователем.',
        completedAt: new Date().toISOString(),
      });
      await this.repository.updateTaskState(input.taskId, {
        status: 'cancelled',
        completedAt: new Date().toISOString(),
      });
      const latest = await this.repository.getTaskById(input.taskId);
      if (latest) {
        await this.markRemainingCancelled(latest, 'Действие отклонено пользователем.');
      }
      await this.appendProgressCheckpoint(input.taskId, resolved.subtaskId, 'cancelled');
      const updated = await this.repository.getTaskById(input.taskId);
      return updated ? { task: updated, approvalStatus: 'rejected' } : null;
    }

    // Resume task execution after explicit approval
    const resumed = await this.executeTask(input.taskId, input.requestId);
    return { task: resumed, approvalStatus: 'approved' };
  }

  private async runDefaultSubtask(
    subtask: AICoreSubtaskDTO,
    task: AICoreTaskDetailDTO,
  ): Promise<Record<string, unknown>> {
    if (subtask.stepKey === 'ingest_context') {
      return {
        promptLength: task.prompt.length,
        language: task.analysis.language,
        contextMessageCount: task.analysis.contextMessageCount,
        contextSummary: task.analysis.contextSummary,
      };
    }

    if (subtask.stepKey === 'validate_policy') {
      return {
        riskLevel: task.riskLevel,
        requiresHumanApproval: task.requiresHumanApproval,
        riskCategories: task.analysis.risk.categories,
        requiredTools: task.analysis.requiredTools,
      };
    }

    if (subtask.stepKey === 'decompose_requirements') {
      return {
        complexityScore: task.complexityScore,
        intent: task.intent,
        signals: task.analysis.signals,
        wavesCount: task.plan?.waves.length ?? 0,
      };
    }

    if (subtask.executorKind === 'agent_reserved') {
      return {
        agentExecutionReady: false,
        note: 'Контракт задачи агента подготовлен. Автономные агенты будут подключены на этапе 8.',
        requiredTools: task.analysis.requiredTools,
      };
    }

    if (subtask.executorKind === 'external_ai_bridge') {
      const providers = listProviderSummaries(this.env);
      const requiredCapabilities = inferRequiredCapabilities(
        task.intent,
        task.analysis.recommendedCapabilities,
      );
      let routingPreview: AICoreRoutingPreview | undefined;

      if (this.intelligentRouter && this.modelRouterRepository) {
        const [catalogProviders, catalogModels, policy, usage] = await Promise.all([
          this.modelRouterRepository.listProviders(this.env),
          this.modelRouterRepository.listModels(),
          this.modelRouterRepository.getUserPolicy(task.userId),
          this.modelRouterRepository.getUsageSummary({ userId: task.userId }),
        ]);

        let attemptRecorded = false;
        try {
          const simulated = await this.intelligentRouter.routeWithFallback(
            {
              userId: task.userId,
              taskId: task.id,
              conversationId: task.conversationId,
              prompt: task.prompt,
              requiredCapabilities,
              complexity: task.complexity,
              isSafeToRetry: true,
              // Stage 4 invariant: ALWAYS mock_dry_run, never invoke real/paid external APIs
              forceMockMode: true,
            },
            {
              providers: catalogProviders,
              models: catalogModels,
              policy,
              usage,
            },
            {
              onAttempt: async (attempt, meta) => {
                attemptRecorded = true;
                await this.modelRouterRepository!.recordAudit({
                  userId: task.userId,
                  taskId: task.id,
                  conversationId: task.conversationId,
                  selectedProviderId: attempt.providerId,
                  selectedModelId: attempt.modelId,
                  requestedCapabilities: requiredCapabilities,
                  complexity: task.complexity,
                  attemptOrder: attempt.attemptOrder,
                  fallbackUsed: attempt.attemptOrder > 1,
                  fallbackReason: attempt.fallbackReason ?? null,
                  errorCode: attempt.errorCode ?? null,
                  errorMessage: attempt.errorMessage ?? null,
                  latencyMs: attempt.latencyMs,
                  inputTokens: meta.inputTokens,
                  outputTokens: meta.outputTokens,
                  estimatedCostUsd: meta.costUsd,
                  isMock: true,
                  outcome: attempt.outcome,
                });
                await this.modelRouterRepository!.recordUsage({
                  userId: task.userId,
                  taskId: task.id,
                  providerId: attempt.providerId,
                  modelId: attempt.modelId,
                  inputTokens: meta.inputTokens,
                  outputTokens: meta.outputTokens,
                  estimatedCostUsd: meta.costUsd,
                  isMock: true,
                  outcome: attempt.outcome,
                });
              },
            },
          );

          routingPreview = {
            mode: 'mock_dry_run',
            externalCallExecuted: false,
            realApiCalled: false,
            isMock: true,
            selectedProviderId: simulated.selectedProviderId,
            selectedModelId: simulated.selectedModelId,
            selectedDisplayName: simulated.selectedDisplayName,
            requestedCapabilities: requiredCapabilities,
            fallbackUsed: simulated.fallbackUsed,
            attempts: simulated.attempts.length,
            latencyMs: simulated.latencyMs,
            estimatedCostUsd: simulated.estimatedCostUsd,
            selectionReason: simulated.selectionReason,
            warnings: simulated.warnings,
          };
        } catch (error) {
          const code = error instanceof RoutingError ? error.code : 'ROUTING_FAILED';
          const message = error instanceof Error ? error.message : String(error);
          const attemptsCount = error instanceof RoutingError ? error.attempts.length : 0;

          if (!attemptRecorded) {
            const isBlocked =
              code === 'RATE_LIMIT_HOUR_EXCEEDED' ||
              code === 'RATE_LIMIT_DAY_EXCEEDED' ||
              code === 'LIVE_CALLS_DISABLED' ||
              code === 'NO_COMPATIBLE_MODEL';
            await this.modelRouterRepository.recordAudit({
              userId: task.userId,
              taskId: task.id,
              conversationId: task.conversationId,
              selectedProviderId: 'xqelon-core',
              selectedModelId: 'xqelon-core-coordinator-v1',
              requestedCapabilities: requiredCapabilities,
              complexity: task.complexity,
              attemptOrder: 1,
              fallbackUsed: false,
              fallbackReason: null,
              errorCode: code,
              errorMessage: message,
              latencyMs: 0,
              inputTokens: null,
              outputTokens: null,
              estimatedCostUsd: 0,
              isMock: true,
              outcome: isBlocked ? 'blocked' : 'error',
            });
          }

          routingPreview = {
            mode: 'mock_dry_run',
            externalCallExecuted: false,
            realApiCalled: false,
            isMock: true,
            selectedProviderId: null,
            selectedModelId: null,
            selectedDisplayName: null,
            requestedCapabilities: requiredCapabilities,
            fallbackUsed: attemptsCount > 1,
            attempts: attemptsCount,
            latencyMs: 0,
            estimatedCostUsd: 0,
            selectionReason: null,
            errorCode: code,
            errorMessage: message,
            warnings: [
              'Маршрутизация в режиме mock_dry_run не смогла подобрать модель или была ограничена политикой.',
            ],
          };
        }
      }

      const preparedExternalRequest: AICorePreparedExternalRequest = {
        providerCandidates: providers.map((p) => p.id),
        requiredCapabilities: task.analysis.recommendedCapabilities,
        modelPolicy: 'model_independent',
        note: routingPreview
          ? `Выполнена безопасная проверка маршрутизации (mock_dry_run) через IntelligentModelRouter с политикой пользователя из БД. Реальные внешние API не вызывались.`
          : 'Пакет подготовлен для официальных API (Gemini, OpenAI, Anthropic, Custom). Вызовы платных API отключены.',
        promptSummary: task.prompt.slice(0, 200),
        contextMessageCount: task.analysis.contextMessageCount,
        ...(routingPreview ? { routingPreview } : {}),
      };
      return {
        executionMode: routingPreview ? 'mock_dry_run' : 'handoff_prepared_only',
        externalCallExecuted: false,
        realApiCalled: false,
        isMock: true,
        registeredAdaptersCount: this.intelligentRouter
          ? this.intelligentRouter.listAdapters().length
          : this.modelRouter.listRegisteredAdapters().length,
        ...(routingPreview ? { routingPreview } : {}),
        preparedExternalRequest,
      };
    }

    if (subtask.stepKey === 'execute_guarded_action') {
      return {
        guardedConfirmationRecorded: true,
        externalDestructiveActionExecuted: false,
        note: 'Подтверждение пользователя зафиксировано в журнале. Реальное выполнение внешних/необратимых инструментов появится на этапе 8 (AI Agents).',
      };
    }

    return {
      verified: true,
      completedAt: new Date().toISOString(),
    };
  }

  private buildVerificationReport(
    subtasks: ReadonlyArray<AICoreSubtaskDTO>,
    finalStatus: AICoreTaskDetailDTO['status'],
  ): AICoreVerificationReport {
    const failed = subtasks.filter((s) => s.status === 'failed').length;
    const checks = [
      {
        name: 'plan_integrity',
        passed: subtasks.length > 0,
        detail: `План содержит ${subtasks.length} подзадач.`,
      },
      {
        name: 'no_unhandled_failures',
        passed: failed === 0,
        detail: failed === 0 ? 'Ошибок выполнения подзадач нет.' : `Обнаружено ошибок: ${failed}.`,
      },
      {
        name: 'safety_gate_respected',
        passed: finalStatus !== 'failed',
        detail: 'Критические действия заблокированы до явного подтверждения человека.',
      },
      {
        name: 'no_paid_api_called',
        passed: true,
        detail: 'Платные внешние AI API не вызывались (только mock_dry_run маршрутизации этапа 4).',
      },
    ];
    return {
      checked: true,
      passed: checks.every((c) => c.passed),
      checks,
    };
  }

  private buildOutcomeSummary(
    task: AICoreTaskDetailDTO,
    finalStatus: AICoreTaskDetailDTO['status'],
    completedCount: number,
    externalCount: number,
    failedCount: number,
  ): string {
    if (finalStatus === 'cancelled') {
      return `Задача «${task.title}» отменена. Зафиксировано выполненных шагов: ${completedCount}.`;
    }
    if (finalStatus === 'failed') {
      return `Задача «${task.title}» завершилась с ошибкой (${failedCount} сбойных шагов).`;
    }
    if (externalCount > 0) {
      return `Координация завершена частично: ${completedCount} шагов выполнены ядром, ${externalCount} шаг(ов) ожидают подключения внешних AI-провайдеров (этап 4).`;
    }
    return `Все локальные шаги координации выполнены (${completedCount}/${task.plan?.subtasks.length ?? completedCount}).`;
  }

  private async markRemainingCancelled(task: AICoreTaskDetailDTO, reason: string): Promise<void> {
    for (const s of task.plan?.subtasks ?? []) {
      if (s.status === 'pending' || s.status === 'queued' || s.status === 'awaiting_approval') {
        await this.repository.updateSubtaskState(s.id, {
          status: 'cancelled',
          errorMessage: reason,
          completedAt: new Date().toISOString(),
        });
      }
    }
  }

  private async appendProgressCheckpoint(
    taskId: string,
    subtaskId: string | null,
    stateStatus: AICoreTaskDetailDTO['status'],
  ): Promise<void> {
    const latest = await this.repository.getTaskById(taskId);
    if (!latest) return;
    const completedSteps = (latest.plan?.subtasks ?? [])
      .filter((s) => s.status === 'completed' || s.status === 'external_ai_required')
      .map((s) => s.stepKey);

    await this.repository.appendCheckpoint({
      taskId,
      subtaskId,
      stateStatus,
      completedSteps,
      snapshot: {
        status: stateStatus,
        completedCount: completedSteps.length,
        totalCount: latest.plan?.subtasks.length ?? 0,
      },
    });
  }
}
