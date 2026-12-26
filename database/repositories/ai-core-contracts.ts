/**
 * Persistence contract for Stage 3 Own AI Core.
 * Implemented by both PostgresAICoreRepository (PostgreSQL) and
 * MemoryAICoreRepository (for tests / local non-PG dev).
 */

import type {
  AICoreApprovalDTO,
  AICoreApprovalStatus,
  AICoreCheckpointDTO,
  AICoreEventDTO,
  AICoreEventLevel,
  AICorePlanDTO,
  AICoreRequestAnalysis,
  AICoreRiskCategory,
  AICoreRiskLevel,
  AICoreSubtaskDTO,
  AICoreSubtaskStatus,
  AICoreTaskDetailDTO,
  AICoreTaskResultDTO,
  AICoreTaskStatus,
  AICoreTaskSummaryDTO,
} from '../../shared/ai-core-types.ts';
import type { GeneratedExecutionPlan } from '../../ai-core/planner/task-planner.ts';

export interface CreateTaskWithPlanInput {
  userId: string;
  conversationId: string | null;
  title: string;
  prompt: string;
  analysis: AICoreRequestAnalysis;
  plan: GeneratedExecutionPlan;
}

export interface AICoreRepository {
  createTaskWithPlan(input: CreateTaskWithPlanInput): Promise<AICoreTaskDetailDTO>;
  listTasks(options: { userId?: string; limit?: number }): Promise<AICoreTaskSummaryDTO[]>;
  getTaskById(taskId: string): Promise<AICoreTaskDetailDTO | null>;
  updateTaskState(
    taskId: string,
    patch: {
      status?: AICoreTaskStatus;
      result?: AICoreTaskResultDTO | null;
      errorMessage?: string | null;
      cancelRequested?: boolean;
      completedAt?: string | null;
    },
  ): Promise<void>;
  updateSubtaskState(
    subtaskId: string,
    patch: {
      status?: AICoreSubtaskStatus;
      attemptCount?: number;
      output?: Record<string, unknown> | null;
      errorMessage?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    },
  ): Promise<void>;
  createApprovalRequest(input: {
    taskId: string;
    subtaskId: string;
    requestedByUserId: string;
    riskLevel: Exclude<AICoreRiskLevel, 'low'>;
    riskCategories: AICoreRiskCategory[];
    actionSummary: string;
    reason: string;
  }): Promise<AICoreApprovalDTO>;
  resolveApproval(input: {
    approvalId: string;
    taskId: string;
    decidedByUserId: string;
    status: Exclude<AICoreApprovalStatus, 'pending'>;
    decisionNote?: string | null;
  }): Promise<AICoreApprovalDTO | null>;
  cancelPendingApprovals(taskId: string, reason: string): Promise<void>;
  appendCheckpoint(input: {
    taskId: string;
    subtaskId?: string | null;
    stateStatus: AICoreTaskStatus;
    completedSteps: string[];
    snapshot: Record<string, unknown>;
  }): Promise<AICoreCheckpointDTO>;
  appendEvent(input: {
    taskId: string;
    subtaskId?: string | null;
    eventType: string;
    level: AICoreEventLevel;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<AICoreEventDTO>;
  getPlanByTaskId(taskId: string): Promise<AICorePlanDTO | null>;
  getSubtasksByTaskId(taskId: string): Promise<AICoreSubtaskDTO[]>;
}
