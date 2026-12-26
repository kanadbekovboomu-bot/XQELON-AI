/**
 * In-memory implementation of MultiAIRepository for unit/integration tests
 * and non-PostgreSQL local development mode.
 */

import { randomUUID } from 'node:crypto';
import type {
  MultiAIComparisonDTO,
  MultiAIConflictDTO,
  MultiAIEventDTO,
  MultiAIModelResultDTO,
  MultiAIParticipantDTO,
  MultiAIRunDetailDTO,
  MultiAIRunSummaryDTO,
  MultiAISynthesisDTO,
  MultiAIVerificationDTO,
} from '../../shared/multi-ai-types.ts';
import type { CreateMultiAIRunInput, MultiAIRepository } from './multi-ai-contracts.ts';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MemoryMultiAIRepository implements MultiAIRepository {
  private runs = new Map<string, MultiAIRunDetailDTO>();

  async createRunWithSubtasks(input: CreateMultiAIRunInput): Promise<MultiAIRunDetailDTO> {
    const now = new Date().toISOString();
    const runId = randomUUID();
    const detail: MultiAIRunDetailDTO = {
      id: runId,
      userId: input.userId,
      sourceAiTaskId: input.sourceAiTaskId,
      title: input.title,
      prompt: input.prompt,
      collectiveRequired: input.collectiveRequired,
      collectiveReason: input.collectiveReason,
      strategy: input.strategy,
      maxConcurrency: input.maxConcurrency,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
      status: 'pending',
      cancelRequested: false,
      forceMockMode: true,
      executionMode: 'mock_dry_run',
      errorMessage: null,
      startedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      subtasks: input.subtasks.map((s) => ({
        id: randomUUID(),
        runId,
        stepKey: s.stepKey,
        orderIndex: s.orderIndex,
        title: s.title,
        description: s.description,
        requiredCapabilities: [...s.requiredCapabilities],
        dependsOn: [...s.dependsOn],
        status: 'pending',
        attemptCount: 0,
        maxRetries: s.maxRetries,
        timeoutMs: s.timeoutMs,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
      })),
      participants: [],
      results: [],
      comparison: null,
      verifications: [],
      conflicts: [],
      synthesis: null,
      events: [],
    };
    this.runs.set(runId, detail);
    return clone(detail);
  }

  async listRuns(options: { userId?: string; limit?: number }): Promise<MultiAIRunSummaryDTO[]> {
    const limit = Math.max(1, Math.min(100, options.limit ?? 30));
    return Array.from(this.runs.values())
      .filter((r) => (!options.userId ? true : r.userId === options.userId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(({ subtasks: _s, participants: _p, results: _r, comparison: _c, verifications: _v, conflicts: _cf, synthesis: _sy, events: _e, ...summary }) =>
        clone(summary),
      );
  }

  async getRunById(runId: string): Promise<MultiAIRunDetailDTO | null> {
    const found = this.runs.get(runId);
    return found ? clone(found) : null;
  }

  async updateRunState(
    runId: string,
    patch: Parameters<MultiAIRepository['updateRunState']>[1],
  ): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) return;
    if (patch.status !== undefined) run.status = patch.status;
    if (patch.cancelRequested !== undefined) run.cancelRequested = patch.cancelRequested;
    if (patch.errorMessage !== undefined) run.errorMessage = patch.errorMessage;
    if (patch.startedAt !== undefined) run.startedAt = patch.startedAt;
    if (patch.completedAt !== undefined) run.completedAt = patch.completedAt;
    run.updatedAt = new Date().toISOString();
  }

  async updateSubtaskState(
    subtaskId: string,
    patch: Parameters<MultiAIRepository['updateSubtaskState']>[1],
  ): Promise<void> {
    for (const run of this.runs.values()) {
      const sub = run.subtasks.find((s) => s.id === subtaskId);
      if (!sub) continue;
      if (patch.status !== undefined) sub.status = patch.status;
      if (patch.attemptCount !== undefined) sub.attemptCount = patch.attemptCount;
      if (patch.errorMessage !== undefined) sub.errorMessage = patch.errorMessage;
      if (patch.startedAt !== undefined) sub.startedAt = patch.startedAt;
      if (patch.completedAt !== undefined) sub.completedAt = patch.completedAt;
      run.updatedAt = new Date().toISOString();
      return;
    }
  }

  async createParticipant(
    input: Parameters<MultiAIRepository['createParticipant']>[0],
  ): Promise<MultiAIParticipantDTO> {
    const run = this.runs.get(input.runId);
    if (!run) throw new Error('Run not found');
    const dto: MultiAIParticipantDTO = {
      id: randomUUID(),
      ...input,
      createdAt: new Date().toISOString(),
    };
    run.participants.push(dto);
    return clone(dto);
  }

  async createModelResult(
    input: Parameters<MultiAIRepository['createModelResult']>[0],
  ): Promise<MultiAIModelResultDTO> {
    const run = this.runs.get(input.runId);
    if (!run) throw new Error('Run not found');
    const dto: MultiAIModelResultDTO = {
      id: randomUUID(),
      runId: input.runId,
      subtaskId: input.subtaskId,
      participantId: input.participantId,
      providerId: input.providerId,
      modelId: input.modelId,
      content: input.content,
      status: input.status,
      isMock: true,
      latencyMs: input.latencyMs,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      estimatedCostUsd: input.estimatedCostUsd,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      metadata: input.metadata ? clone(input.metadata) : {},
      createdAt: new Date().toISOString(),
    };
    run.results.push(dto);
    return clone(dto);
  }

  async saveComparison(
    input: Omit<MultiAIComparisonDTO, 'id' | 'createdAt'>,
  ): Promise<MultiAIComparisonDTO> {
    const run = this.runs.get(input.runId);
    if (!run) throw new Error('Run not found');
    const dto: MultiAIComparisonDTO = {
      id: randomUUID(),
      ...clone(input),
      createdAt: new Date().toISOString(),
    };
    run.comparison = dto;
    return clone(dto);
  }

  async saveVerifications(
    items: ReadonlyArray<Omit<MultiAIVerificationDTO, 'id' | 'createdAt'>>,
  ): Promise<MultiAIVerificationDTO[]> {
    const saved: MultiAIVerificationDTO[] = [];
    const now = new Date().toISOString();
    for (const item of items) {
      const run = this.runs.get(item.runId);
      if (!run) continue;
      const dto: MultiAIVerificationDTO = {
        id: randomUUID(),
        ...clone(item),
        createdAt: now,
      };
      run.verifications.push(dto);
      saved.push(clone(dto));
    }
    return saved;
  }

  async saveConflicts(
    items: Parameters<MultiAIRepository['saveConflicts']>[0],
  ): Promise<MultiAIConflictDTO[]> {
    const saved: MultiAIConflictDTO[] = [];
    const now = new Date().toISOString();
    for (const item of items) {
      const run = this.runs.get(item.runId);
      if (!run) continue;
      const dto: MultiAIConflictDTO = {
        id: randomUUID(),
        runId: item.runId,
        conflictKey: item.conflictKey,
        topic: item.topic,
        severity: item.severity,
        claims: clone(item.claims),
        missingData: item.missingData,
        status: item.status,
        resolutionNote: null,
        resolvedByUserId: null,
        history: clone(item.history),
        createdAt: now,
        updatedAt: now,
      };
      run.conflicts.push(dto);
      saved.push(clone(dto));
    }
    return saved;
  }

  async updateConflictResolution(
    conflictId: string,
    runId: string,
    patch: Parameters<MultiAIRepository['updateConflictResolution']>[2],
  ): Promise<MultiAIConflictDTO | null> {
    const run = this.runs.get(runId);
    if (!run) return null;
    const target = run.conflicts.find((c) => c.id === conflictId);
    if (!target) return null;
    target.status = patch.status;
    target.resolutionNote = patch.resolutionNote;
    target.resolvedByUserId = patch.resolvedByUserId;
    target.history = clone(patch.history);
    target.updatedAt = new Date().toISOString();
    return clone(target);
  }

  async saveSynthesis(
    input: Omit<MultiAISynthesisDTO, 'id' | 'createdAt'>,
  ): Promise<MultiAISynthesisDTO> {
    const run = this.runs.get(input.runId);
    if (!run) throw new Error('Run not found');
    const dto: MultiAISynthesisDTO = {
      id: randomUUID(),
      ...clone(input),
      createdAt: new Date().toISOString(),
    };
    run.synthesis = dto;
    return clone(dto);
  }

  async appendEvent(
    input: Parameters<MultiAIRepository['appendEvent']>[0],
  ): Promise<MultiAIEventDTO> {
    const run = this.runs.get(input.runId);
    if (!run) throw new Error('Run not found');
    const dto: MultiAIEventDTO = {
      id: randomUUID(),
      runId: input.runId,
      subtaskId: input.subtaskId ?? null,
      participantId: input.participantId ?? null,
      eventType: input.eventType,
      level: input.level,
      message: input.message,
      metadata: input.metadata ? clone(input.metadata) : {},
      createdAt: new Date().toISOString(),
    };
    run.events.push(dto);
    return clone(dto);
  }
}
