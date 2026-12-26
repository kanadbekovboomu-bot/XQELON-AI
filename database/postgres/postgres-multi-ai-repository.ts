/**
 * Parameterized PostgreSQL implementation of MultiAIRepository (Stage 5).
 * Persists all 9 Multi-AI tables safely with foreign keys to users, ai_tasks,
 * api_providers, and ai_models.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { ModelCapability } from '../../shared/model-router-types.ts';
import type {
  MultiAIComparisonDTO,
  MultiAIConflictDTO,
  MultiAIConflictHistoryEntry,
  MultiAIEventDTO,
  MultiAIModelResultDTO,
  MultiAIParticipantDTO,
  MultiAIRunDetailDTO,
  MultiAIRunStatus,
  MultiAIRunSummaryDTO,
  MultiAISubtaskDTO,
  MultiAISynthesisDTO,
  MultiAIVerificationCheck,
  MultiAIVerificationDTO,
} from '../../shared/multi-ai-types.ts';
import type { CreateMultiAIRunInput, MultiAIRepository } from '../repositories/multi-ai-contracts.ts';

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapRunSummary(row: Record<string, unknown>): MultiAIRunSummaryDTO {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    sourceAiTaskId: row.source_ai_task_id ? String(row.source_ai_task_id) : null,
    title: String(row.title),
    prompt: String(row.prompt),
    collectiveRequired: Boolean(row.collective_required),
    collectiveReason: String(row.collective_reason ?? ''),
    strategy: String(row.strategy) as MultiAIRunSummaryDTO['strategy'],
    maxConcurrency: Number(row.max_concurrency ?? 2),
    timeoutMs: Number(row.timeout_ms ?? 10000),
    maxRetries: Number(row.max_retries ?? 1),
    status: String(row.status) as MultiAIRunStatus,
    cancelRequested: Boolean(row.cancel_requested),
    forceMockMode: Boolean(row.force_mock_mode ?? true),
    executionMode: 'mock_dry_run',
    errorMessage: row.error_message ? String(row.error_message) : null,
    startedAt: row.started_at ? toIso(row.started_at) : null,
    completedAt: row.completed_at ? toIso(row.completed_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapSubtask(row: Record<string, unknown>): MultiAISubtaskDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    stepKey: String(row.step_key),
    orderIndex: Number(row.order_index ?? 0),
    title: String(row.title),
    description: String(row.description ?? ''),
    requiredCapabilities: asArray<ModelCapability>(row.required_capabilities_json),
    dependsOn: asArray<string>(row.depends_on_json),
    status: String(row.status) as MultiAISubtaskDTO['status'],
    attemptCount: Number(row.attempt_count ?? 0),
    maxRetries: Number(row.max_retries ?? 1),
    timeoutMs: Number(row.timeout_ms ?? 10000),
    errorMessage: row.error_message ? String(row.error_message) : null,
    startedAt: row.started_at ? toIso(row.started_at) : null,
    completedAt: row.completed_at ? toIso(row.completed_at) : null,
  };
}

function mapParticipant(row: Record<string, unknown>): MultiAIParticipantDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    subtaskId: String(row.subtask_id),
    roleLabel: String(row.role_label),
    providerId: String(row.provider_id),
    modelId: String(row.model_id),
    fallbackUsed: Boolean(row.fallback_used),
    selectionReason: String(row.selection_reason ?? ''),
    status: String(row.status) as MultiAIParticipantDTO['status'],
    createdAt: toIso(row.created_at),
  };
}

function mapResult(row: Record<string, unknown>): MultiAIModelResultDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    subtaskId: String(row.subtask_id),
    participantId: String(row.participant_id),
    providerId: String(row.provider_id),
    modelId: String(row.model_id),
    content: String(row.content ?? ''),
    status: String(row.status) as MultiAIModelResultDTO['status'],
    isMock: Boolean(row.is_mock ?? true),
    latencyMs: row.latency_ms === null || row.latency_ms === undefined ? null : Number(row.latency_ms),
    inputTokens: row.input_tokens === null || row.input_tokens === undefined ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null || row.output_tokens === undefined ? null : Number(row.output_tokens),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    metadata: asRecord(row.metadata_json),
    createdAt: toIso(row.created_at),
  };
}

function mapComparison(row: Record<string, unknown>): MultiAIComparisonDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    matchingClaims: asArray<MultiAIComparisonDTO['matchingClaims'][number]>(row.matching_claims_json),
    contradictions: asArray<MultiAIComparisonDTO['contradictions'][number]>(row.contradictions_json),
    incompleteResults: asArray<MultiAIComparisonDTO['incompleteResults'][number]>(row.incomplete_results_json),
    missingParts: asArray<string>(row.missing_parts_json),
    taskAlignment: asArray<MultiAIComparisonDTO['taskAlignment'][number]>(row.task_alignment_json),
    honestDisclaimer: String(row.honest_disclaimer ?? ''),
    createdAt: toIso(row.created_at),
  };
}

function mapVerification(row: Record<string, unknown>): MultiAIVerificationDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    resultId: row.result_id ? String(row.result_id) : null,
    passed: Boolean(row.passed),
    structureValid: Boolean(row.structure_valid),
    completenessPassed: Boolean(row.completeness_passed),
    hasContradictions: Boolean(row.has_contradictions),
    requiresExtraCheck: Boolean(row.requires_extra_check),
    checks: asArray<MultiAIVerificationCheck>(row.checks_json),
    rejectionReasons: asArray<string>(row.rejection_reasons_json),
    consensusWarning: String(row.consensus_warning ?? ''),
    createdAt: toIso(row.created_at),
  };
}

function mapConflict(row: Record<string, unknown>): MultiAIConflictDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    conflictKey: String(row.conflict_key),
    topic: String(row.topic),
    severity: String(row.severity) as MultiAIConflictDTO['severity'],
    claims: asArray<MultiAIConflictDTO['claims'][number]>(row.claims_json),
    missingData: String(row.missing_data ?? ''),
    status: String(row.status) as MultiAIConflictDTO['status'],
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    resolvedByUserId: row.resolved_by_user_id ? String(row.resolved_by_user_id) : null,
    history: asArray<MultiAIConflictHistoryEntry>(row.history_json),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapSynthesis(row: Record<string, unknown>): MultiAISynthesisDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    summary: String(row.summary ?? ''),
    combinedPoints: asArray<string>(row.combined_points_json),
    importantDetails: asArray<string>(row.important_details_json),
    uncertainties: asArray<string>(row.uncertainties_json),
    unresolvedConflictIds: asArray<string>(row.unresolved_conflict_ids_json),
    deduplicatedCount: Number(row.deduplicated_count ?? 0),
    sources: asArray<MultiAISynthesisDTO['sources'][number]>(row.sources_json),
    isMock: Boolean(row.is_mock ?? true),
    honestDisclaimer: String(row.honest_disclaimer ?? ''),
    createdAt: toIso(row.created_at),
  };
}

function mapEvent(row: Record<string, unknown>): MultiAIEventDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    subtaskId: row.subtask_id ? String(row.subtask_id) : null,
    participantId: row.participant_id ? String(row.participant_id) : null,
    eventType: String(row.event_type),
    level: String(row.level) as MultiAIEventDTO['level'],
    message: String(row.message),
    metadata: asRecord(row.metadata_json),
    createdAt: toIso(row.created_at),
  };
}

export class PostgresMultiAIRepository implements MultiAIRepository {
  constructor(private readonly pool: Pool) {}

  async createRunWithSubtasks(input: CreateMultiAIRunInput): Promise<MultiAIRunDetailDTO> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const runId = randomUUID();
      await client.query(
        `INSERT INTO multi_ai_runs (
           id, user_id, source_ai_task_id, title, prompt,
           collective_required, collective_reason, strategy,
           max_concurrency, timeout_ms, max_retries, status,
           force_mock_mode, execution_mode
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',TRUE,'mock_dry_run')`,
        [
          runId,
          input.userId,
          input.sourceAiTaskId,
          input.title,
          input.prompt,
          input.collectiveRequired,
          input.collectiveReason,
          input.strategy,
          input.maxConcurrency,
          input.timeoutMs,
          input.maxRetries,
        ],
      );

      for (const s of input.subtasks) {
        await client.query(
          `INSERT INTO multi_ai_subtasks (
             id, run_id, step_key, order_index, title, description,
             required_capabilities_json, depends_on_json, status,
             max_retries, timeout_ms
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,'pending',$9,$10)`,
          [
            randomUUID(),
            runId,
            s.stepKey,
            s.orderIndex,
            s.title,
            s.description,
            JSON.stringify(s.requiredCapabilities),
            JSON.stringify(s.dependsOn),
            s.maxRetries,
            s.timeoutMs,
          ],
        );
      }
      await client.query('COMMIT');
      const created = await this.getRunById(runId);
      if (!created) throw new Error('Failed to load created Multi-AI run');
      return created;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listRuns(options: { userId?: string; limit?: number }): Promise<MultiAIRunSummaryDTO[]> {
    const limit = Math.max(1, Math.min(100, options.limit ?? 30));
    if (options.userId) {
      const res = await this.pool.query(
        'SELECT * FROM multi_ai_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
        [options.userId, limit],
      );
      return res.rows.map((row) => mapRunSummary(row as Record<string, unknown>));
    }
    const res = await this.pool.query(
      'SELECT * FROM multi_ai_runs ORDER BY created_at DESC LIMIT $1',
      [limit],
    );
    return res.rows.map((row) => mapRunSummary(row as Record<string, unknown>));
  }

  async getRunById(runId: string): Promise<MultiAIRunDetailDTO | null> {
    const runRes = await this.pool.query('SELECT * FROM multi_ai_runs WHERE id = $1', [runId]);
    if (runRes.rowCount === 0) return null;

    const [subtasksRes, participantsRes, resultsRes, compRes, verifRes, confRes, synRes, evRes] =
      await Promise.all([
        this.pool.query('SELECT * FROM multi_ai_subtasks WHERE run_id = $1 ORDER BY order_index ASC', [runId]),
        this.pool.query('SELECT * FROM multi_ai_participants WHERE run_id = $1 ORDER BY created_at ASC', [runId]),
        this.pool.query('SELECT * FROM multi_ai_model_results WHERE run_id = $1 ORDER BY created_at ASC', [runId]),
        this.pool.query('SELECT * FROM multi_ai_comparisons WHERE run_id = $1', [runId]),
        this.pool.query('SELECT * FROM multi_ai_verifications WHERE run_id = $1 ORDER BY created_at ASC', [runId]),
        this.pool.query('SELECT * FROM multi_ai_conflicts WHERE run_id = $1 ORDER BY created_at ASC', [runId]),
        this.pool.query('SELECT * FROM multi_ai_syntheses WHERE run_id = $1', [runId]),
        this.pool.query('SELECT * FROM multi_ai_events WHERE run_id = $1 ORDER BY created_at ASC', [runId]),
      ]);

    const summary = mapRunSummary(runRes.rows[0] as Record<string, unknown>);
    return {
      ...summary,
      subtasks: subtasksRes.rows.map((r) => mapSubtask(r as Record<string, unknown>)),
      participants: participantsRes.rows.map((r) => mapParticipant(r as Record<string, unknown>)),
      results: resultsRes.rows.map((r) => mapResult(r as Record<string, unknown>)),
      comparison: compRes.rowCount ? mapComparison(compRes.rows[0] as Record<string, unknown>) : null,
      verifications: verifRes.rows.map((r) => mapVerification(r as Record<string, unknown>)),
      conflicts: confRes.rows.map((r) => mapConflict(r as Record<string, unknown>)),
      synthesis: synRes.rowCount ? mapSynthesis(synRes.rows[0] as Record<string, unknown>) : null,
      events: evRes.rows.map((r) => mapEvent(r as Record<string, unknown>)),
    };
  }

  async updateRunState(
    runId: string,
    patch: Parameters<MultiAIRepository['updateRunState']>[1],
  ): Promise<void> {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    if (patch.status !== undefined) {
      values.push(patch.status);
      sets.push(`status = $${values.length}`);
    }
    if (patch.cancelRequested !== undefined) {
      values.push(patch.cancelRequested);
      sets.push(`cancel_requested = $${values.length}`);
    }
    if (patch.errorMessage !== undefined) {
      values.push(patch.errorMessage);
      sets.push(`error_message = $${values.length}`);
    }
    if (patch.startedAt !== undefined) {
      values.push(patch.startedAt);
      sets.push(`started_at = $${values.length}`);
    }
    if (patch.completedAt !== undefined) {
      values.push(patch.completedAt);
      sets.push(`completed_at = $${values.length}`);
    }
    values.push(runId);
    await this.pool.query(
      `UPDATE multi_ai_runs SET ${sets.join(', ')} WHERE id = $${values.length}`,
      values,
    );
  }

  async updateSubtaskState(
    subtaskId: string,
    patch: Parameters<MultiAIRepository['updateSubtaskState']>[1],
  ): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];
    if (patch.status !== undefined) {
      values.push(patch.status);
      sets.push(`status = $${values.length}`);
    }
    if (patch.attemptCount !== undefined) {
      values.push(patch.attemptCount);
      sets.push(`attempt_count = $${values.length}`);
    }
    if (patch.errorMessage !== undefined) {
      values.push(patch.errorMessage);
      sets.push(`error_message = $${values.length}`);
    }
    if (patch.startedAt !== undefined) {
      values.push(patch.startedAt);
      sets.push(`started_at = $${values.length}`);
    }
    if (patch.completedAt !== undefined) {
      values.push(patch.completedAt);
      sets.push(`completed_at = $${values.length}`);
    }
    if (sets.length === 0) return;
    values.push(subtaskId);
    await this.pool.query(
      `UPDATE multi_ai_subtasks SET ${sets.join(', ')} WHERE id = $${values.length}`,
      values,
    );
  }

  async createParticipant(
    input: Parameters<MultiAIRepository['createParticipant']>[0],
  ): Promise<MultiAIParticipantDTO> {
    const res = await this.pool.query(
      `INSERT INTO multi_ai_participants (
         id, run_id, subtask_id, role_label, provider_id, model_id,
         fallback_used, selection_reason, status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [
        randomUUID(),
        input.runId,
        input.subtaskId,
        input.roleLabel,
        input.providerId,
        input.modelId,
        input.fallbackUsed,
        input.selectionReason,
        input.status,
      ],
    );
    return mapParticipant(res.rows[0] as Record<string, unknown>);
  }

  async createModelResult(
    input: Parameters<MultiAIRepository['createModelResult']>[0],
  ): Promise<MultiAIModelResultDTO> {
    const res = await this.pool.query(
      `INSERT INTO multi_ai_model_results (
         id, run_id, subtask_id, participant_id, provider_id, model_id,
         content, status, is_mock, latency_ms, input_tokens, output_tokens,
         estimated_cost_usd, error_code, error_message, metadata_json
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$10,$11,$12,$13,$14,$15::jsonb)
       RETURNING *`,
      [
        randomUUID(),
        input.runId,
        input.subtaskId,
        input.participantId,
        input.providerId,
        input.modelId,
        input.content,
        input.status,
        input.latencyMs,
        input.inputTokens,
        input.outputTokens,
        input.estimatedCostUsd,
        input.errorCode ?? null,
        input.errorMessage ?? null,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    return mapResult(res.rows[0] as Record<string, unknown>);
  }

  async saveComparison(
    input: Omit<MultiAIComparisonDTO, 'id' | 'createdAt'>,
  ): Promise<MultiAIComparisonDTO> {
    const res = await this.pool.query(
      `INSERT INTO multi_ai_comparisons (
         id, run_id, matching_claims_json, contradictions_json,
         incomplete_results_json, missing_parts_json, task_alignment_json, honest_disclaimer
       )
       VALUES ($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8)
       ON CONFLICT (run_id) DO UPDATE SET
         matching_claims_json = EXCLUDED.matching_claims_json,
         contradictions_json = EXCLUDED.contradictions_json,
         incomplete_results_json = EXCLUDED.incomplete_results_json,
         missing_parts_json = EXCLUDED.missing_parts_json,
         task_alignment_json = EXCLUDED.task_alignment_json,
         honest_disclaimer = EXCLUDED.honest_disclaimer
       RETURNING *`,
      [
        randomUUID(),
        input.runId,
        JSON.stringify(input.matchingClaims),
        JSON.stringify(input.contradictions),
        JSON.stringify(input.incompleteResults),
        JSON.stringify(input.missingParts),
        JSON.stringify(input.taskAlignment),
        input.honestDisclaimer,
      ],
    );
    return mapComparison(res.rows[0] as Record<string, unknown>);
  }

  async saveVerifications(
    items: ReadonlyArray<Omit<MultiAIVerificationDTO, 'id' | 'createdAt'>>,
  ): Promise<MultiAIVerificationDTO[]> {
    const saved: MultiAIVerificationDTO[] = [];
    for (const item of items) {
      const res = await this.pool.query(
        `INSERT INTO multi_ai_verifications (
           id, run_id, result_id, passed, structure_valid, completeness_passed,
           has_contradictions, requires_extra_check, checks_json,
           rejection_reasons_json, consensus_warning
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)
         RETURNING *`,
        [
          randomUUID(),
          item.runId,
          item.resultId,
          item.passed,
          item.structureValid,
          item.completenessPassed,
          item.hasContradictions,
          item.requiresExtraCheck,
          JSON.stringify(item.checks),
          JSON.stringify(item.rejectionReasons),
          item.consensusWarning,
        ],
      );
      saved.push(mapVerification(res.rows[0] as Record<string, unknown>));
    }
    return saved;
  }

  async saveConflicts(
    items: Parameters<MultiAIRepository['saveConflicts']>[0],
  ): Promise<MultiAIConflictDTO[]> {
    const saved: MultiAIConflictDTO[] = [];
    for (const item of items) {
      const res = await this.pool.query(
        `INSERT INTO multi_ai_conflicts (
           id, run_id, conflict_key, topic, severity, claims_json,
           missing_data, status, history_json
         )
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9::jsonb)
         ON CONFLICT (run_id, conflict_key) DO UPDATE SET
           topic = EXCLUDED.topic,
           claims_json = EXCLUDED.claims_json,
           missing_data = EXCLUDED.missing_data,
           updated_at = NOW()
         RETURNING *`,
        [
          randomUUID(),
          item.runId,
          item.conflictKey,
          item.topic,
          item.severity,
          JSON.stringify(item.claims),
          item.missingData,
          item.status,
          JSON.stringify(item.history),
        ],
      );
      saved.push(mapConflict(res.rows[0] as Record<string, unknown>));
    }
    return saved;
  }

  async updateConflictResolution(
    conflictId: string,
    runId: string,
    patch: Parameters<MultiAIRepository['updateConflictResolution']>[2],
  ): Promise<MultiAIConflictDTO | null> {
    const res = await this.pool.query(
      `UPDATE multi_ai_conflicts
       SET status = $1,
           resolution_note = $2,
           resolved_by_user_id = $3,
           history_json = $4::jsonb,
           updated_at = NOW()
       WHERE id = $5 AND run_id = $6
       RETURNING *`,
      [
        patch.status,
        patch.resolutionNote,
        patch.resolvedByUserId,
        JSON.stringify(patch.history),
        conflictId,
        runId,
      ],
    );
    if (res.rowCount === 0) return null;
    return mapConflict(res.rows[0] as Record<string, unknown>);
  }

  async saveSynthesis(
    input: Omit<MultiAISynthesisDTO, 'id' | 'createdAt'>,
  ): Promise<MultiAISynthesisDTO> {
    const res = await this.pool.query(
      `INSERT INTO multi_ai_syntheses (
         id, run_id, summary, combined_points_json, important_details_json,
         uncertainties_json, unresolved_conflict_ids_json, deduplicated_count,
         sources_json, is_mock, honest_disclaimer
       )
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9::jsonb,TRUE,$10)
       ON CONFLICT (run_id) DO UPDATE SET
         summary = EXCLUDED.summary,
         combined_points_json = EXCLUDED.combined_points_json,
         important_details_json = EXCLUDED.important_details_json,
         uncertainties_json = EXCLUDED.uncertainties_json,
         unresolved_conflict_ids_json = EXCLUDED.unresolved_conflict_ids_json,
         deduplicated_count = EXCLUDED.deduplicated_count,
         sources_json = EXCLUDED.sources_json,
         honest_disclaimer = EXCLUDED.honest_disclaimer
       RETURNING *`,
      [
        randomUUID(),
        input.runId,
        input.summary,
        JSON.stringify(input.combinedPoints),
        JSON.stringify(input.importantDetails),
        JSON.stringify(input.uncertainties),
        JSON.stringify(input.unresolvedConflictIds),
        input.deduplicatedCount,
        JSON.stringify(input.sources),
        input.honestDisclaimer,
      ],
    );
    return mapSynthesis(res.rows[0] as Record<string, unknown>);
  }

  async appendEvent(
    input: Parameters<MultiAIRepository['appendEvent']>[0],
  ): Promise<MultiAIEventDTO> {
    const res = await this.pool.query(
      `INSERT INTO multi_ai_events (
         id, run_id, subtask_id, participant_id, event_type, level, message, metadata_json
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
       RETURNING *`,
      [
        randomUUID(),
        input.runId,
        input.subtaskId ?? null,
        input.participantId ?? null,
        input.eventType,
        input.level,
        input.message,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    return mapEvent(res.rows[0] as Record<string, unknown>);
  }
}
