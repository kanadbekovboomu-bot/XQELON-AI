/**
 * Parameterized PostgreSQL implementation of AICoreRepository (Stage 3).
 * Uses pg.Pool with strict $1..$N parameter binding and transactions.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  AICoreApprovalDTO,
  AICoreApprovalStatus,
  AICoreCheckpointDTO,
  AICoreComplexity,
  AICoreEventDTO,
  AICoreEventLevel,
  AICoreExecutorKind,
  AICoreIntent,
  AICorePlanDTO,
  AICorePlanStrategy,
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
import type { AICoreRepository, CreateTaskWithPlanInput } from '../repositories/ai-core-contracts.ts';

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapTaskSummary(row: Record<string, unknown>): AICoreTaskSummaryDTO {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    title: String(row.title),
    prompt: String(row.prompt),
    status: String(row.status) as AICoreTaskStatus,
    intent: String(row.intent) as AICoreIntent,
    complexity: String(row.complexity) as AICoreComplexity,
    complexityScore: Number(row.complexity_score ?? 0),
    requiresExternalAi: Boolean(row.requires_external_ai),
    requiresHumanApproval: Boolean(row.requires_human_approval),
    riskLevel: String(row.risk_level) as AICoreRiskLevel,
    errorMessage: row.error_message ? String(row.error_message) : null,
    cancelRequested: Boolean(row.cancel_requested),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    completedAt: row.completed_at ? toIso(row.completed_at) : null,
  };
}

function mapSubtask(row: Record<string, unknown>): AICoreSubtaskDTO {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    planId: String(row.plan_id),
    stepKey: String(row.step_key),
    orderIndex: Number(row.order_index ?? 0),
    title: String(row.title),
    description: String(row.description),
    executorKind: String(row.executor_kind) as AICoreExecutorKind,
    dependsOn: asArray<string>(row.depends_on),
    status: String(row.status) as AICoreSubtaskStatus,
    attemptCount: Number(row.attempt_count ?? 0),
    maxRetries: Number(row.max_retries ?? 0),
    timeoutMs: Number(row.timeout_ms ?? 10000),
    requiresApproval: Boolean(row.requires_approval),
    approvalReason: row.approval_reason ? String(row.approval_reason) : null,
    output: row.output_json ? asObject(row.output_json) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    startedAt: row.started_at ? toIso(row.started_at) : null,
    completedAt: row.completed_at ? toIso(row.completed_at) : null,
  };
}

function mapApproval(row: Record<string, unknown>): AICoreApprovalDTO {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    subtaskId: String(row.subtask_id),
    requestedByUserId: String(row.requested_by_user_id),
    decidedByUserId: row.decided_by_user_id ? String(row.decided_by_user_id) : null,
    riskLevel: String(row.risk_level) as Exclude<AICoreRiskLevel, 'low'>,
    riskCategories: asArray<AICoreRiskCategory>(row.risk_categories),
    actionSummary: String(row.action_summary),
    reason: String(row.reason),
    status: String(row.status) as AICoreApprovalStatus,
    decisionNote: row.decision_note ? String(row.decision_note) : null,
    createdAt: toIso(row.created_at),
    decidedAt: row.decided_at ? toIso(row.decided_at) : null,
  };
}

function mapCheckpoint(row: Record<string, unknown>): AICoreCheckpointDTO {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    subtaskId: row.subtask_id ? String(row.subtask_id) : null,
    sequenceNo: Number(row.sequence_no ?? 1),
    stateStatus: String(row.state_status) as AICoreTaskStatus,
    completedSteps: asArray<string>(row.completed_steps),
    snapshot: asObject(row.snapshot_json),
    createdAt: toIso(row.created_at),
  };
}

function mapEvent(row: Record<string, unknown>): AICoreEventDTO {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    subtaskId: row.subtask_id ? String(row.subtask_id) : null,
    eventType: String(row.event_type),
    level: String(row.level) as AICoreEventLevel,
    message: String(row.message),
    metadata: asObject(row.metadata_json),
    createdAt: toIso(row.created_at),
  };
}

export class PostgresAICoreRepository implements AICoreRepository {
  constructor(private readonly pool: Pool) {}

  async createTaskWithPlan(input: CreateTaskWithPlanInput): Promise<AICoreTaskDetailDTO> {
    const taskId = randomUUID();
    const planId = randomUUID();
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO ai_tasks (
           id, user_id, conversation_id, title, prompt, status, intent,
           complexity, complexity_score, requires_external_ai, requires_human_approval,
           risk_level, analysis_json
         )
         VALUES ($1, $2, $3, $4, $5, 'planned', $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          taskId,
          input.userId,
          input.conversationId,
          input.title,
          input.prompt,
          input.analysis.intent,
          input.analysis.complexity,
          input.analysis.complexityScore,
          input.analysis.requiresExternalAi,
          input.analysis.risk.requiresHumanApproval,
          input.analysis.risk.level,
          JSON.stringify(input.analysis),
        ],
      );

      await client.query(
        `INSERT INTO ai_task_plans (
           id, task_id, strategy, version, execution_order, waves_json, summary
         )
         VALUES ($1, $2, $3, 1, $4::jsonb, $5::jsonb, $6)`,
        [
          planId,
          taskId,
          input.plan.strategy,
          JSON.stringify(input.plan.executionOrder),
          JSON.stringify(input.plan.waves),
          input.plan.summary,
        ],
      );

      for (const spec of input.plan.subtasks) {
        await client.query(
          `INSERT INTO ai_task_subtasks (
             id, task_id, plan_id, step_key, order_index, title, description,
             executor_kind, depends_on, status, max_retries, timeout_ms,
             requires_approval, approval_reason
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'pending', $10, $11, $12, $13)`,
          [
            randomUUID(),
            taskId,
            planId,
            spec.stepKey,
            spec.orderIndex,
            spec.title,
            spec.description,
            spec.executorKind,
            JSON.stringify(spec.dependsOn),
            spec.maxRetries,
            spec.timeoutMs,
            spec.requiresApproval,
            spec.approvalReason,
          ],
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const created = await this.getTaskById(taskId);
    if (!created) throw new Error('Failed to reload created AI Core task');
    return created;
  }

  async listTasks(options: { userId?: string; limit?: number }): Promise<AICoreTaskSummaryDTO[]> {
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    if (options.userId) {
      const result = await this.pool.query(
        `SELECT * FROM ai_tasks
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [options.userId, limit],
      );
      return result.rows.map((row) => mapTaskSummary(row as Record<string, unknown>));
    }

    const result = await this.pool.query(
      `SELECT * FROM ai_tasks
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return result.rows.map((row) => mapTaskSummary(row as Record<string, unknown>));
  }

  async getTaskById(taskId: string): Promise<AICoreTaskDetailDTO | null> {
    const taskRes = await this.pool.query('SELECT * FROM ai_tasks WHERE id = $1', [taskId]);
    if (taskRes.rowCount === 0) return null;
    const row = taskRes.rows[0] as Record<string, unknown>;
    const summary = mapTaskSummary(row);

    const [plan, approvalsRes, checkpointsRes, eventsRes] = await Promise.all([
      this.getPlanByTaskId(taskId),
      this.pool.query(
        'SELECT * FROM ai_task_approvals WHERE task_id = $1 ORDER BY created_at DESC',
        [taskId],
      ),
      this.pool.query(
        'SELECT * FROM ai_task_checkpoints WHERE task_id = $1 ORDER BY sequence_no ASC',
        [taskId],
      ),
      this.pool.query(
        'SELECT * FROM ai_task_events WHERE task_id = $1 ORDER BY created_at ASC LIMIT 200',
        [taskId],
      ),
    ]);

    return {
      ...summary,
      analysis: asObject(row.analysis_json) as unknown as AICoreRequestAnalysis,
      plan,
      approvals: approvalsRes.rows.map((r) => mapApproval(r as Record<string, unknown>)),
      checkpoints: checkpointsRes.rows.map((r) => mapCheckpoint(r as Record<string, unknown>)),
      events: eventsRes.rows.map((r) => mapEvent(r as Record<string, unknown>)),
      result: row.result_json ? (row.result_json as AICoreTaskResultDTO) : null,
    };
  }

  async updateTaskState(
    taskId: string,
    patch: {
      status?: AICoreTaskStatus;
      result?: AICoreTaskResultDTO | null;
      errorMessage?: string | null;
      cancelRequested?: boolean;
      completedAt?: string | null;
    },
  ): Promise<void> {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];

    if (patch.status !== undefined) {
      values.push(patch.status);
      sets.push(`status = $${values.length}`);
    }
    if (patch.result !== undefined) {
      values.push(patch.result === null ? null : JSON.stringify(patch.result));
      sets.push(`result_json = $${values.length}::jsonb`);
    }
    if (patch.errorMessage !== undefined) {
      values.push(patch.errorMessage);
      sets.push(`error_message = $${values.length}`);
    }
    if (patch.cancelRequested !== undefined) {
      values.push(patch.cancelRequested);
      sets.push(`cancel_requested = $${values.length}`);
    }
    if (patch.completedAt !== undefined) {
      values.push(patch.completedAt);
      sets.push(`completed_at = $${values.length}`);
    }

    values.push(taskId);
    await this.pool.query(
      `UPDATE ai_tasks SET ${sets.join(', ')} WHERE id = $${values.length}`,
      values,
    );
  }

  async updateSubtaskState(
    subtaskId: string,
    patch: {
      status?: AICoreSubtaskStatus;
      attemptCount?: number;
      output?: Record<string, unknown> | null;
      errorMessage?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    },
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
    if (patch.output !== undefined) {
      values.push(patch.output === null ? null : JSON.stringify(patch.output));
      sets.push(`output_json = $${values.length}::jsonb`);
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
      `UPDATE ai_task_subtasks SET ${sets.join(', ')} WHERE id = $${values.length}`,
      values,
    );
  }

  async createApprovalRequest(input: {
    taskId: string;
    subtaskId: string;
    requestedByUserId: string;
    riskLevel: Exclude<AICoreRiskLevel, 'low'>;
    riskCategories: AICoreRiskCategory[];
    actionSummary: string;
    reason: string;
  }): Promise<AICoreApprovalDTO> {
    const id = randomUUID();
    const res = await this.pool.query(
      `INSERT INTO ai_task_approvals (
         id, task_id, subtask_id, requested_by_user_id, risk_level,
         risk_categories, action_summary, reason, status
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 'pending')
       RETURNING *`,
      [
        id,
        input.taskId,
        input.subtaskId,
        input.requestedByUserId,
        input.riskLevel,
        JSON.stringify(input.riskCategories),
        input.actionSummary,
        input.reason,
      ],
    );
    return mapApproval(res.rows[0] as Record<string, unknown>);
  }

  async resolveApproval(input: {
    approvalId: string;
    taskId: string;
    decidedByUserId: string;
    status: Exclude<AICoreApprovalStatus, 'pending'>;
    decisionNote?: string | null;
  }): Promise<AICoreApprovalDTO | null> {
    const res = await this.pool.query(
      `UPDATE ai_task_approvals
       SET status = $1,
           decided_by_user_id = $2,
           decision_note = $3,
           decided_at = NOW()
       WHERE id = $4 AND task_id = $5 AND status = 'pending'
       RETURNING *`,
      [input.status, input.decidedByUserId, input.decisionNote ?? null, input.approvalId, input.taskId],
    );
    if (res.rowCount === 0) return null;
    return mapApproval(res.rows[0] as Record<string, unknown>);
  }

  async cancelPendingApprovals(taskId: string, reason: string): Promise<void> {
    await this.pool.query(
      `UPDATE ai_task_approvals
       SET status = 'cancelled', decision_note = $1, decided_at = NOW()
       WHERE task_id = $2 AND status = 'pending'`,
      [reason, taskId],
    );
  }

  async appendCheckpoint(input: {
    taskId: string;
    subtaskId?: string | null;
    stateStatus: AICoreTaskStatus;
    completedSteps: string[];
    snapshot: Record<string, unknown>;
  }): Promise<AICoreCheckpointDTO> {
    const id = randomUUID();
    const res = await this.pool.query(
      `INSERT INTO ai_task_checkpoints (
         id, task_id, subtask_id, sequence_no, state_status, completed_steps, snapshot_json
       )
       SELECT $1, $2, $3,
              COALESCE(MAX(sequence_no), 0) + 1,
              $4, $5::jsonb, $6::jsonb
       FROM ai_task_checkpoints
       WHERE task_id = $2
       RETURNING *`,
      [
        id,
        input.taskId,
        input.subtaskId ?? null,
        input.stateStatus,
        JSON.stringify(input.completedSteps),
        JSON.stringify(input.snapshot),
      ],
    );
    return mapCheckpoint(res.rows[0] as Record<string, unknown>);
  }

  async appendEvent(input: {
    taskId: string;
    subtaskId?: string | null;
    eventType: string;
    level: AICoreEventLevel;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<AICoreEventDTO> {
    const id = randomUUID();
    const res = await this.pool.query(
      `INSERT INTO ai_task_events (
         id, task_id, subtask_id, event_type, level, message, metadata_json
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *`,
      [
        id,
        input.taskId,
        input.subtaskId ?? null,
        input.eventType,
        input.level,
        input.message,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    return mapEvent(res.rows[0] as Record<string, unknown>);
  }

  async getPlanByTaskId(taskId: string): Promise<AICorePlanDTO | null> {
    const planRes = await this.pool.query(
      'SELECT * FROM ai_task_plans WHERE task_id = $1',
      [taskId],
    );
    if (planRes.rowCount === 0) return null;
    const row = planRes.rows[0] as Record<string, unknown>;
    const subtasks = await this.getSubtasksByTaskId(taskId);
    return {
      id: String(row.id),
      taskId: String(row.task_id),
      strategy: String(row.strategy) as AICorePlanStrategy,
      version: Number(row.version ?? 1),
      executionOrder: asArray<string>(row.execution_order),
      waves: asArray<string[]>(row.waves_json),
      summary: String(row.summary),
      createdAt: toIso(row.created_at),
      subtasks,
    };
  }

  async getSubtasksByTaskId(taskId: string): Promise<AICoreSubtaskDTO[]> {
    const res = await this.pool.query(
      'SELECT * FROM ai_task_subtasks WHERE task_id = $1 ORDER BY order_index ASC',
      [taskId],
    );
    return res.rows.map((row) => mapSubtask(row as Record<string, unknown>));
  }
}
