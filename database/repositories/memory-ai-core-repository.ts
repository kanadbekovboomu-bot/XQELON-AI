/**
 * In-memory implementation of AICoreRepository used in unit/API tests
 * and local non-PostgreSQL development mode.
 */

import { randomUUID } from 'node:crypto';
import type {
  AICoreApprovalDTO,
  AICoreCheckpointDTO,
  AICoreEventDTO,
  AICorePlanDTO,
  AICoreSubtaskDTO,
  AICoreTaskDetailDTO,
  AICoreTaskSummaryDTO,
} from '../../shared/ai-core-types.ts';
import type { AICoreRepository, CreateTaskWithPlanInput } from './ai-core-contracts.ts';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MemoryAICoreRepository implements AICoreRepository {
  private tasks = new Map<string, AICoreTaskDetailDTO>();
  private subtaskIndex = new Map<string, string>(); // subtaskId -> taskId

  async createTaskWithPlan(input: CreateTaskWithPlanInput): Promise<AICoreTaskDetailDTO> {
    const now = new Date().toISOString();
    const taskId = randomUUID();
    const planId = randomUUID();

    const subtasks: AICoreSubtaskDTO[] = input.plan.subtasks.map((spec) => {
      const id = randomUUID();
      this.subtaskIndex.set(id, taskId);
      return {
        id,
        taskId,
        planId,
        stepKey: spec.stepKey,
        orderIndex: spec.orderIndex,
        title: spec.title,
        description: spec.description,
        executorKind: spec.executorKind,
        dependsOn: [...spec.dependsOn],
        status: 'pending',
        attemptCount: 0,
        maxRetries: spec.maxRetries,
        timeoutMs: spec.timeoutMs,
        requiresApproval: spec.requiresApproval,
        approvalReason: spec.approvalReason,
        output: null,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
      };
    });

    const plan: AICorePlanDTO = {
      id: planId,
      taskId,
      strategy: input.plan.strategy,
      version: 1,
      executionOrder: [...input.plan.executionOrder],
      waves: input.plan.waves.map((wave) => [...wave]),
      summary: input.plan.summary,
      createdAt: now,
      subtasks,
    };

    const task: AICoreTaskDetailDTO = {
      id: taskId,
      userId: input.userId,
      conversationId: input.conversationId,
      title: input.title,
      prompt: input.prompt,
      status: 'planned',
      intent: input.analysis.intent,
      complexity: input.analysis.complexity,
      complexityScore: input.analysis.complexityScore,
      requiresExternalAi: input.analysis.requiresExternalAi,
      requiresHumanApproval: input.analysis.risk.requiresHumanApproval,
      riskLevel: input.analysis.risk.level,
      errorMessage: null,
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      analysis: clone(input.analysis),
      plan,
      approvals: [],
      checkpoints: [],
      events: [],
      result: null,
    };

    this.tasks.set(taskId, task);
    return clone(task);
  }

  async listTasks(options: { userId?: string; limit?: number }): Promise<AICoreTaskSummaryDTO[]> {
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    const all = Array.from(this.tasks.values())
      .filter((task) => (!options.userId ? true : task.userId === options.userId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);

    return all.map(({ analysis: _a, plan: _p, approvals: _ap, checkpoints: _c, events: _e, result: _r, ...summary }) =>
      clone(summary),
    );
  }

  async getTaskById(taskId: string): Promise<AICoreTaskDetailDTO | null> {
    const task = this.tasks.get(taskId);
    return task ? clone(task) : null;
  }

  async updateTaskState(
    taskId: string,
    patch: {
      status?: AICoreTaskDetailDTO['status'];
      result?: AICoreTaskDetailDTO['result'];
      errorMessage?: string | null;
      cancelRequested?: boolean;
      completedAt?: string | null;
    },
  ): Promise<void> {
    const task = this.tasks.get(taskId);
    if (!task) return;
    if (patch.status !== undefined) task.status = patch.status;
    if (patch.result !== undefined) task.result = clone(patch.result);
    if (patch.errorMessage !== undefined) task.errorMessage = patch.errorMessage;
    if (patch.cancelRequested !== undefined) task.cancelRequested = patch.cancelRequested;
    if (patch.completedAt !== undefined) task.completedAt = patch.completedAt;
    task.updatedAt = new Date().toISOString();
  }

  async updateSubtaskState(
    subtaskId: string,
    patch: {
      status?: AICoreSubtaskDTO['status'];
      attemptCount?: number;
      output?: Record<string, unknown> | null;
      errorMessage?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    },
  ): Promise<void> {
    const taskId = this.subtaskIndex.get(subtaskId);
    if (!taskId) return;
    const task = this.tasks.get(taskId);
    const subtask = task?.plan?.subtasks.find((s) => s.id === subtaskId);
    if (!task || !subtask) return;

    if (patch.status !== undefined) subtask.status = patch.status;
    if (patch.attemptCount !== undefined) subtask.attemptCount = patch.attemptCount;
    if (patch.output !== undefined) subtask.output = clone(patch.output);
    if (patch.errorMessage !== undefined) subtask.errorMessage = patch.errorMessage;
    if (patch.startedAt !== undefined) subtask.startedAt = patch.startedAt;
    if (patch.completedAt !== undefined) subtask.completedAt = patch.completedAt;
    task.updatedAt = new Date().toISOString();
  }

  async createApprovalRequest(input: {
    taskId: string;
    subtaskId: string;
    requestedByUserId: string;
    riskLevel: AICoreApprovalDTO['riskLevel'];
    riskCategories: AICoreApprovalDTO['riskCategories'];
    actionSummary: string;
    reason: string;
  }): Promise<AICoreApprovalDTO> {
    const task = this.tasks.get(input.taskId);
    if (!task) throw new Error('Task not found');
    const approval: AICoreApprovalDTO = {
      id: randomUUID(),
      taskId: input.taskId,
      subtaskId: input.subtaskId,
      requestedByUserId: input.requestedByUserId,
      decidedByUserId: null,
      riskLevel: input.riskLevel,
      riskCategories: [...input.riskCategories],
      actionSummary: input.actionSummary,
      reason: input.reason,
      status: 'pending',
      decisionNote: null,
      createdAt: new Date().toISOString(),
      decidedAt: null,
    };
    task.approvals.unshift(approval);
    task.updatedAt = new Date().toISOString();
    return clone(approval);
  }

  async resolveApproval(input: {
    approvalId: string;
    taskId: string;
    decidedByUserId: string;
    status: Exclude<AICoreApprovalDTO['status'], 'pending'>;
    decisionNote?: string | null;
  }): Promise<AICoreApprovalDTO | null> {
    const task = this.tasks.get(input.taskId);
    if (!task) return null;
    const approval = task.approvals.find((a) => a.id === input.approvalId);
    if (!approval || approval.status !== 'pending') return null;

    approval.status = input.status;
    approval.decidedByUserId = input.decidedByUserId;
    approval.decisionNote = input.decisionNote ?? null;
    approval.decidedAt = new Date().toISOString();
    task.updatedAt = new Date().toISOString();
    return clone(approval);
  }

  async cancelPendingApprovals(taskId: string, reason: string): Promise<void> {
    const task = this.tasks.get(taskId);
    if (!task) return;
    const now = new Date().toISOString();
    for (const approval of task.approvals) {
      if (approval.status === 'pending') {
        approval.status = 'cancelled';
        approval.decisionNote = reason;
        approval.decidedAt = now;
      }
    }
  }

  async appendCheckpoint(input: {
    taskId: string;
    subtaskId?: string | null;
    stateStatus: AICoreCheckpointDTO['stateStatus'];
    completedSteps: string[];
    snapshot: Record<string, unknown>;
  }): Promise<AICoreCheckpointDTO> {
    const task = this.tasks.get(input.taskId);
    if (!task) throw new Error('Task not found');
    const checkpoint: AICoreCheckpointDTO = {
      id: randomUUID(),
      taskId: input.taskId,
      subtaskId: input.subtaskId ?? null,
      sequenceNo: task.checkpoints.length + 1,
      stateStatus: input.stateStatus,
      completedSteps: [...input.completedSteps],
      snapshot: clone(input.snapshot),
      createdAt: new Date().toISOString(),
    };
    task.checkpoints.push(checkpoint);
    return clone(checkpoint);
  }

  async appendEvent(input: {
    taskId: string;
    subtaskId?: string | null;
    eventType: string;
    level: AICoreEventDTO['level'];
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<AICoreEventDTO> {
    const task = this.tasks.get(input.taskId);
    if (!task) throw new Error('Task not found');
    const event: AICoreEventDTO = {
      id: randomUUID(),
      taskId: input.taskId,
      subtaskId: input.subtaskId ?? null,
      eventType: input.eventType,
      level: input.level,
      message: input.message,
      metadata: clone(input.metadata ?? {}),
      createdAt: new Date().toISOString(),
    };
    task.events.push(event);
    return clone(event);
  }

  async getPlanByTaskId(taskId: string): Promise<AICorePlanDTO | null> {
    const task = this.tasks.get(taskId);
    return task?.plan ? clone(task.plan) : null;
  }

  async getSubtasksByTaskId(taskId: string): Promise<AICoreSubtaskDTO[]> {
    const task = this.tasks.get(taskId);
    return task?.plan ? clone(task.plan.subtasks) : [];
  }
}
