/**
 * Shared Stage 5 domain contracts for XQELON AI Multi-AI System.
 * Strictly mock-only external execution (forceMockMode = true, realApiCalled = false).
 * Does NOT start Stage 6 (Memory System) or modify main chat flow.
 */

import type { ModelCapability } from './model-router-types.ts';

export type MultiAIRunStatus =
  | 'pending'
  | 'planning'
  | 'running'
  | 'comparing'
  | 'verifying'
  | 'synthesizing'
  | 'completed'
  | 'completed_with_conflicts'
  | 'completed_partial'
  | 'failed'
  | 'cancelled';

export type MultiAISubtaskStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export type MultiAIParticipantStatus =
  | 'pending'
  | 'assigned'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type MultiAIConflictStatus =
  | 'open'
  | 'needs_verification'
  | 'escalated_to_user'
  | 'resolved';

export type MultiAIConflictSeverity = 'low' | 'medium' | 'high';

export type MultiAIEventLevel = 'info' | 'warn' | 'error' | 'security';

export interface MultiAISubtaskDTO {
  id: string;
  runId: string;
  stepKey: string;
  orderIndex: number;
  title: string;
  description: string;
  requiredCapabilities: ModelCapability[];
  dependsOn: string[];
  status: MultiAISubtaskStatus;
  attemptCount: number;
  maxRetries: number;
  timeoutMs: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface MultiAIParticipantDTO {
  id: string;
  runId: string;
  subtaskId: string;
  roleLabel: string;
  providerId: string;
  modelId: string;
  fallbackUsed: boolean;
  selectionReason: string;
  status: MultiAIParticipantStatus;
  createdAt: string;
}

export interface MultiAIModelResultDTO {
  id: string;
  runId: string;
  subtaskId: string;
  participantId: string;
  providerId: string;
  modelId: string;
  content: string;
  status: 'success' | 'error' | 'cancelled' | 'blocked';
  isMock: boolean;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number;
  errorCode: string | null;
  errorMessage: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface MultiAIContradictionItem {
  topic: string;
  severity: MultiAIConflictSeverity;
  claims: Array<{
    resultId: string;
    modelId: string;
    providerId: string;
    statement: string;
  }>;
  missingData: string;
}

export interface MultiAIComparisonDTO {
  id: string;
  runId: string;
  matchingClaims: Array<{
    topic: string;
    models: string[];
    statement: string;
  }>;
  contradictions: MultiAIContradictionItem[];
  incompleteResults: Array<{
    resultId: string;
    modelId: string;
    reason: string;
  }>;
  missingParts: string[];
  taskAlignment: Array<{
    resultId: string;
    modelId: string;
    heuristicCoverageRatio: number;
    note: string;
  }>;
  honestDisclaimer: string;
  createdAt: string;
}

export interface MultiAIVerificationCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface MultiAIVerificationDTO {
  id: string;
  runId: string;
  resultId: string | null;
  passed: boolean;
  structureValid: boolean;
  completenessPassed: boolean;
  hasContradictions: boolean;
  requiresExtraCheck: boolean;
  checks: MultiAIVerificationCheck[];
  rejectionReasons: string[];
  consensusWarning: string;
  createdAt: string;
}

export interface MultiAIConflictHistoryEntry {
  at: string;
  actorUserId: string | null;
  status: MultiAIConflictStatus;
  note: string;
}

export interface MultiAIConflictDTO {
  id: string;
  runId: string;
  conflictKey: string;
  topic: string;
  severity: MultiAIConflictSeverity;
  claims: Array<{
    resultId: string;
    modelId: string;
    providerId: string;
    statement: string;
  }>;
  missingData: string;
  status: MultiAIConflictStatus;
  resolutionNote: string | null;
  resolvedByUserId: string | null;
  history: MultiAIConflictHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface MultiAISynthesisDTO {
  id: string;
  runId: string;
  summary: string;
  combinedPoints: string[];
  importantDetails: string[];
  uncertainties: string[];
  unresolvedConflictIds: string[];
  deduplicatedCount: number;
  sources: Array<{
    resultId: string;
    providerId: string;
    modelId: string;
    isMock: boolean;
  }>;
  isMock: boolean;
  honestDisclaimer: string;
  createdAt: string;
}

export interface MultiAIEventDTO {
  id: string;
  runId: string;
  subtaskId: string | null;
  participantId: string | null;
  eventType: string;
  level: MultiAIEventLevel;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface MultiAIRunSummaryDTO {
  id: string;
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
  status: MultiAIRunStatus;
  cancelRequested: boolean;
  forceMockMode: boolean;
  executionMode: 'mock_dry_run';
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MultiAIRunDetailDTO extends MultiAIRunSummaryDTO {
  subtasks: MultiAISubtaskDTO[];
  participants: MultiAIParticipantDTO[];
  results: MultiAIModelResultDTO[];
  comparison: MultiAIComparisonDTO | null;
  verifications: MultiAIVerificationDTO[];
  conflicts: MultiAIConflictDTO[];
  synthesis: MultiAISynthesisDTO | null;
  events: MultiAIEventDTO[];
}
