/**
 * Shared Stage 3 domain contracts for XQELON Own AI Core.
 * Describes deterministic request understanding, DAG task planning, execution lifecycle,
 * checkpoints, human approvals, and model-independent provider handoffs.
 *
 * NOTE: Stage 3 does NOT embed a trained LLM and does NOT execute paid external APIs.
 */

export type AICoreTaskStatus =
  | 'pending'
  | 'analyzing'
  | 'planned'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'completed_partial'
  | 'failed'
  | 'cancelled';

export type AICoreSubtaskStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'skipped'
  | 'external_ai_required'
  | 'failed'
  | 'cancelled';

export type AICoreIntent =
  | 'question'
  | 'planning'
  | 'code_engineering'
  | 'data_analysis'
  | 'research'
  | 'automation'
  | 'high_risk_action'
  | 'conversation';

export type AICoreComplexity = 'simple' | 'moderate' | 'complex' | 'critical';

export type AICoreRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type AICoreRiskCategory =
  | 'financial'
  | 'destructive'
  | 'security_privilege'
  | 'external_communication'
  | 'legal_compliance';

export type AICoreExecutorKind =
  | 'core_internal'
  | 'agent_reserved'
  | 'external_ai_bridge'
  | 'human_approval';

export type AICorePlanStrategy =
  | 'local_deterministic'
  | 'hybrid_handoff'
  | 'approval_guarded';

export type AICoreApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export type AICoreEventLevel = 'info' | 'warn' | 'error' | 'security';

export interface AICoreRiskAssessment {
  level: AICoreRiskLevel;
  requiresHumanApproval: boolean;
  categories: AICoreRiskCategory[];
  reasons: string[];
}

export interface AICoreRequestAnalysis {
  engine: 'deterministic_heuristic_analyzer';
  intent: AICoreIntent;
  intentLabel: string;
  complexity: AICoreComplexity;
  complexityScore: number;
  language: 'ru' | 'en' | 'mixed';
  contextMessageCount: number;
  contextSummary: string;
  requiredTools: string[];
  requiresExternalAi: boolean;
  externalAiReason: string | null;
  recommendedCapabilities: Array<'chat' | 'reasoning' | 'code' | 'vision' | 'tools'>;
  risk: AICoreRiskAssessment;
  signals: string[];
}

export interface AICoreSubtaskDTO {
  id: string;
  taskId: string;
  planId: string;
  stepKey: string;
  orderIndex: number;
  title: string;
  description: string;
  executorKind: AICoreExecutorKind;
  dependsOn: string[];
  status: AICoreSubtaskStatus;
  attemptCount: number;
  maxRetries: number;
  timeoutMs: number;
  requiresApproval: boolean;
  approvalReason: string | null;
  output: Record<string, unknown> | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface AICorePlanDTO {
  id: string;
  taskId: string;
  strategy: AICorePlanStrategy;
  version: number;
  executionOrder: string[];
  waves: string[][];
  summary: string;
  createdAt: string;
  subtasks: AICoreSubtaskDTO[];
}

export interface AICoreApprovalDTO {
  id: string;
  taskId: string;
  subtaskId: string;
  requestedByUserId: string;
  decidedByUserId: string | null;
  riskLevel: Exclude<AICoreRiskLevel, 'low'>;
  riskCategories: AICoreRiskCategory[];
  actionSummary: string;
  reason: string;
  status: AICoreApprovalStatus;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface AICoreCheckpointDTO {
  id: string;
  taskId: string;
  subtaskId: string | null;
  sequenceNo: number;
  stateStatus: AICoreTaskStatus;
  completedSteps: string[];
  snapshot: Record<string, unknown>;
  createdAt: string;
}

export interface AICoreEventDTO {
  id: string;
  taskId: string;
  subtaskId: string | null;
  eventType: string;
  level: AICoreEventLevel;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AICoreRoutingPreview {
  mode: 'mock_dry_run';
  externalCallExecuted: false;
  realApiCalled: false;
  isMock: true;
  selectedProviderId: string | null;
  selectedModelId: string | null;
  selectedDisplayName: string | null;
  requestedCapabilities: string[];
  fallbackUsed: boolean;
  attempts: number;
  latencyMs: number;
  estimatedCostUsd: number;
  selectionReason: string | null;
  errorCode?: string;
  errorMessage?: string;
  warnings: string[];
}

export interface AICorePreparedExternalRequest {
  providerCandidates: string[];
  requiredCapabilities: Array<'chat' | 'reasoning' | 'code' | 'vision' | 'tools'>;
  modelPolicy: 'model_independent';
  note: string;
  promptSummary: string;
  contextMessageCount: number;
  routingPreview?: AICoreRoutingPreview;
}

export interface AICoreVerificationReport {
  checked: boolean;
  passed: boolean;
  checks: Array<{
    name: string;
    passed: boolean;
    detail: string;
  }>;
}

export interface AICoreTaskResultDTO {
  engineMode: 'deterministic_coordinator_no_llm';
  outcome: 'completed' | 'completed_partial' | 'awaiting_approval' | 'failed' | 'cancelled';
  summary: string;
  completedStepCount: number;
  totalStepCount: number;
  externalAiRequired: boolean;
  preparedExternalRequests: AICorePreparedExternalRequest[];
  verification: AICoreVerificationReport;
  fallbackUsed: boolean;
  disclaimer: string;
}

export interface AICoreTaskSummaryDTO {
  id: string;
  userId: string;
  conversationId: string | null;
  title: string;
  prompt: string;
  status: AICoreTaskStatus;
  intent: AICoreIntent;
  complexity: AICoreComplexity;
  complexityScore: number;
  requiresExternalAi: boolean;
  requiresHumanApproval: boolean;
  riskLevel: AICoreRiskLevel;
  errorMessage: string | null;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface AICoreTaskDetailDTO extends AICoreTaskSummaryDTO {
  analysis: AICoreRequestAnalysis;
  plan: AICorePlanDTO | null;
  approvals: AICoreApprovalDTO[];
  checkpoints: AICoreCheckpointDTO[];
  events: AICoreEventDTO[];
  result: AICoreTaskResultDTO | null;
}

export interface AICoreTaskStatusDTO {
  taskId: string;
  status: AICoreTaskStatus;
  riskLevel: AICoreRiskLevel;
  requiresHumanApproval: boolean;
  requiresExternalAi: boolean;
  cancelRequested: boolean;
  progress: {
    completed: number;
    externalAiRequired: number;
    awaitingApproval: number;
    failed: number;
    cancelled: number;
    pending: number;
    total: number;
    percent: number;
  };
  pendingApprovalId: string | null;
  errorMessage: string | null;
  updatedAt: string;
  completedAt: string | null;
}
