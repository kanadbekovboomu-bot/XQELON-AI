/**
 * Repository contract for Stage 5 Multi-AI System persistence.
 * Implemented by both PostgresMultiAIRepository (primary) and MemoryMultiAIRepository (unit tests).
 */

import type { ModelCapability } from '../../shared/model-router-types.ts';
import type {
  MultiAIComparisonDTO,
  MultiAIConflictDTO,
  MultiAIConflictHistoryEntry,
  MultiAIConflictSeverity,
  MultiAIConflictStatus,
  MultiAIEventDTO,
  MultiAIEventLevel,
  MultiAIModelResultDTO,
  MultiAIParticipantDTO,
  MultiAIParticipantStatus,
  MultiAIRunDetailDTO,
  MultiAIRunStatus,
  MultiAIRunSummaryDTO,
  MultiAISubtaskStatus,
  MultiAISynthesisDTO,
  MultiAIVerificationDTO,
} from '../../shared/multi-ai-types.ts';

export interface CreateMultiAIRunInput {
  userId: string;
  sourceAiTaskId: string | null;
  title: string;
  prompt: string;
  collectiveRequired: boolean;
  collectiveReason: string;
  strategy: 'parallel_independent' | 'phased_dag';
  maxConcurrency: number;
  timeoutMs: number;
  maxRetries: number;
  subtasks: Array<{
    stepKey: string;
    orderIndex: number;
    title: string;
    description: string;
    requiredCapabilities: ModelCapability[];
    dependsOn: string[];
    maxRetries: number;
    timeoutMs: number;
  }>;
}

export interface MultiAIRepository {
  createRunWithSubtasks(input: CreateMultiAIRunInput): Promise<MultiAIRunDetailDTO>;
  listRuns(options: { userId?: string; limit?: number }): Promise<MultiAIRunSummaryDTO[]>;
  getRunById(runId: string): Promise<MultiAIRunDetailDTO | null>;
  updateRunState(
    runId: string,
    patch: {
      status?: MultiAIRunStatus;
      cancelRequested?: boolean;
      errorMessage?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    },
  ): Promise<void>;
  updateSubtaskState(
    subtaskId: string,
    patch: {
      status?: MultiAISubtaskStatus;
      attemptCount?: number;
      errorMessage?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    },
  ): Promise<void>;
  createParticipant(input: {
    runId: string;
    subtaskId: string;
    roleLabel: string;
    providerId: string;
    modelId: string;
    fallbackUsed: boolean;
    selectionReason: string;
    status: MultiAIParticipantStatus;
  }): Promise<MultiAIParticipantDTO>;
  createModelResult(input: {
    runId: string;
    subtaskId: string;
    participantId: string;
    providerId: string;
    modelId: string;
    content: string;
    status: MultiAIModelResultDTO['status'];
    isMock: true;
    latencyMs: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    estimatedCostUsd: number;
    errorCode?: string | null;
    errorMessage?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<MultiAIModelResultDTO>;
  saveComparison(input: Omit<MultiAIComparisonDTO, 'id' | 'createdAt'>): Promise<MultiAIComparisonDTO>;
  saveVerifications(
    items: ReadonlyArray<Omit<MultiAIVerificationDTO, 'id' | 'createdAt'>>,
  ): Promise<MultiAIVerificationDTO[]>;
  saveConflicts(
    items: ReadonlyArray<{
      runId: string;
      conflictKey: string;
      topic: string;
      severity: MultiAIConflictSeverity;
      claims: MultiAIConflictDTO['claims'];
      missingData: string;
      status: MultiAIConflictStatus;
      history: MultiAIConflictHistoryEntry[];
    }>,
  ): Promise<MultiAIConflictDTO[]>;
  updateConflictResolution(
    conflictId: string,
    runId: string,
    patch: {
      status: MultiAIConflictStatus;
      resolutionNote: string;
      resolvedByUserId: string | null;
      history: MultiAIConflictHistoryEntry[];
    },
  ): Promise<MultiAIConflictDTO | null>;
  saveSynthesis(input: Omit<MultiAISynthesisDTO, 'id' | 'createdAt'>): Promise<MultiAISynthesisDTO>;
  appendEvent(input: {
    runId: string;
    subtaskId?: string | null;
    participantId?: string | null;
    eventType: string;
    level: MultiAIEventLevel;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<MultiAIEventDTO>;
}
