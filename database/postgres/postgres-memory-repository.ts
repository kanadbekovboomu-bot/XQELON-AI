/**
 * Parameterized PostgreSQL implementation of MemoryRepository (Stage 6).
 * Uses existing extended memory_entries table plus memory_projects,
 * memory_entry_history, memory_user_settings, and memory_contradictions.
 */

import type { Pool } from 'pg';
import {
  ALL_MEMORY_CATEGORIES,
  type MemoryCategory,
  type MemoryContradictionDTO,
  type MemoryContradictionStatus,
  type MemoryEntryDTO,
  type MemoryEntryDetailDTO,
  type MemoryHistoryAction,
  type MemoryHistoryEntryDTO,
  type MemoryProjectChangeDTO,
  type MemoryProjectDTO,
  type MemoryScope,
  type MemoryStatus,
  type MemoryUserSettingsDTO,
} from '../../shared/memory-types.ts';
import type {
  CreateMemoryEntryRecord,
  CreateMemoryProjectRecord,
  ListMemoryEntriesFilter,
  MemoryRepository,
  UpdateMemoryEntryRecord,
  UpdateMemoryProjectRecord,
} from '../repositories/memory-contracts.ts';

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return new Date(val).toISOString();
  return new Date().toISOString();
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((x): x is string => typeof x === 'string');
}

function mapEntryRow(row: Record<string, unknown>): MemoryEntryDTO {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: row.project_id ? String(row.project_id) : null,
    scope: String(row.scope) as MemoryScope,
    category: String(row.category ?? 'fact') as MemoryCategory,
    memoryKey: String(row.memory_key),
    content: String(row.content),
    sourceConversationId: row.source_conversation_id ? String(row.source_conversation_id) : null,
    sourceMessageId: row.source_message_id ? String(row.source_message_id) : null,
    status: String(row.status ?? 'active') as MemoryStatus,
    confidence: Number(row.confidence ?? 0.8),
    isSensitive: Boolean(row.is_sensitive),
    sensitiveConsentGranted: Boolean(row.sensitive_consent_granted),
    untrustedFlag: Boolean(row.untrusted_flag),
    untrustedPatterns: toStringArray(row.untrusted_patterns),
    keywords: toStringArray(row.keywords),
    expiresAt: row.expires_at ? toIso(row.expires_at) : null,
    lastConfirmedAt: row.last_confirmed_at ? toIso(row.last_confirmed_at) : toIso(row.updated_at),
    supersededById: row.superseded_by_id ? String(row.superseded_by_id) : null,
    contradictionGroupId: row.contradiction_group_id ? String(row.contradiction_group_id) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapHistoryRow(row: Record<string, unknown>): MemoryHistoryEntryDTO {
  return {
    id: String(row.id),
    entryId: String(row.entry_id),
    userId: String(row.user_id),
    action: String(row.action) as MemoryHistoryAction,
    previousContent: row.previous_content !== null && row.previous_content !== undefined ? String(row.previous_content) : null,
    newContent: row.new_content !== null && row.new_content !== undefined ? String(row.new_content) : null,
    previousStatus: row.previous_status ? (String(row.previous_status) as MemoryStatus) : null,
    newStatus: row.new_status ? (String(row.new_status) as MemoryStatus) : null,
    reason: String(row.reason ?? ''),
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    createdAt: toIso(row.created_at),
  };
}

function mapProjectRow(row: Record<string, unknown>): MemoryProjectDTO {
  const rawHistory = Array.isArray(row.change_history) ? row.change_history : [];
  const changeHistory: MemoryProjectChangeDTO[] = rawHistory
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((item) => ({
      at: toIso(item.at),
      actorUserId: item.actorUserId ? String(item.actorUserId) : null,
      summary: String(item.summary ?? ''),
    }));

  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    goals: String(row.goals ?? ''),
    techStack: toStringArray(row.tech_stack),
    architectureDecisions: toStringArray(row.architecture_decisions),
    currentStage: String(row.current_stage ?? ''),
    completedTasks: toStringArray(row.completed_tasks),
    remainingTasks: toStringArray(row.remaining_tasks),
    constraints: toStringArray(row.constraints),
    changeHistory,
    entryCount: row.entry_count !== undefined ? Number(row.entry_count) : undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapSettingsRow(row: Record<string, unknown>): MemoryUserSettingsDTO {
  const cats = toStringArray(row.enabled_categories).filter((c): c is MemoryCategory =>
    (ALL_MEMORY_CATEGORIES as ReadonlyArray<string>).includes(c),
  );
  return {
    userId: String(row.user_id),
    memoryEnabled: Boolean(row.memory_enabled),
    shortTermEnabled: Boolean(row.short_term_enabled),
    longTermEnabled: Boolean(row.long_term_enabled),
    projectMemoryEnabled: Boolean(row.project_memory_enabled),
    allowSensitiveMemory: Boolean(row.allow_sensitive_memory),
    consentAcceptedAt: row.consent_accepted_at ? toIso(row.consent_accepted_at) : null,
    enabledCategories: cats.length > 0 ? cats : [...ALL_MEMORY_CATEGORIES],
    defaultTtlHours: Number(row.default_ttl_hours ?? 24),
    updatedAt: toIso(row.updated_at),
  };
}

function mapContradictionRow(row: Record<string, unknown>): MemoryContradictionDTO {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: row.project_id ? String(row.project_id) : null,
    entryAId: String(row.entry_a_id),
    entryBId: String(row.entry_b_id),
    topic: String(row.topic),
    reason: String(row.reason),
    status: String(row.status) as MemoryContradictionStatus,
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    resolvedByUserId: row.resolved_by_user_id ? String(row.resolved_by_user_id) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export class PostgresMemoryRepository implements MemoryRepository {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async getSettings(userId: string): Promise<MemoryUserSettingsDTO> {
    const res = await this.pool.query(
      'SELECT * FROM memory_user_settings WHERE user_id = $1',
      [userId],
    );
    if (res.rows.length > 0) return mapSettingsRow(res.rows[0]);
    return {
      userId,
      memoryEnabled: false,
      shortTermEnabled: true,
      longTermEnabled: false,
      projectMemoryEnabled: false,
      allowSensitiveMemory: false,
      consentAcceptedAt: null,
      enabledCategories: [...ALL_MEMORY_CATEGORIES],
      defaultTtlHours: 24,
      updatedAt: new Date().toISOString(),
    };
  }

  async upsertSettings(
    userId: string,
    patch: Partial<
      Pick<
        MemoryUserSettingsDTO,
        | 'memoryEnabled'
        | 'shortTermEnabled'
        | 'longTermEnabled'
        | 'projectMemoryEnabled'
        | 'allowSensitiveMemory'
        | 'consentAcceptedAt'
        | 'enabledCategories'
        | 'defaultTtlHours'
      >
    >,
  ): Promise<MemoryUserSettingsDTO> {
    const cur = await this.getSettings(userId);
    const next: MemoryUserSettingsDTO = {
      ...cur,
      ...patch,
      enabledCategories: patch.enabledCategories ?? cur.enabledCategories,
      userId,
      updatedAt: new Date().toISOString(),
    };
    const res = await this.pool.query(
      `INSERT INTO memory_user_settings (
        user_id, memory_enabled, short_term_enabled, long_term_enabled,
        project_memory_enabled, allow_sensitive_memory, consent_accepted_at,
        enabled_categories, default_ttl_hours, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        memory_enabled = EXCLUDED.memory_enabled,
        short_term_enabled = EXCLUDED.short_term_enabled,
        long_term_enabled = EXCLUDED.long_term_enabled,
        project_memory_enabled = EXCLUDED.project_memory_enabled,
        allow_sensitive_memory = EXCLUDED.allow_sensitive_memory,
        consent_accepted_at = EXCLUDED.consent_accepted_at,
        enabled_categories = EXCLUDED.enabled_categories,
        default_ttl_hours = EXCLUDED.default_ttl_hours,
        updated_at = NOW()
      RETURNING *`,
      [
        userId,
        next.memoryEnabled,
        next.shortTermEnabled,
        next.longTermEnabled,
        next.projectMemoryEnabled,
        next.allowSensitiveMemory,
        next.consentAcceptedAt,
        JSON.stringify(next.enabledCategories),
        next.defaultTtlHours,
      ],
    );
    return mapSettingsRow(res.rows[0]);
  }

  async listEntries(filter: ListMemoryEntriesFilter): Promise<MemoryEntryDTO[]> {
    const params: unknown[] = [filter.userId];
    const where: string[] = ['user_id = $1'];

    if (filter.scope) {
      params.push(filter.scope);
      where.push(`scope = $${params.length}`);
    }
    if (filter.category) {
      params.push(filter.category);
      where.push(`category = $${params.length}`);
    }
    if (filter.projectId) {
      params.push(filter.projectId);
      where.push(`project_id = $${params.length}`);
    }
    if (filter.status) {
      params.push(filter.status);
      where.push(`status = $${params.length}`);
    }
    if (!filter.includeExpired) {
      where.push('(expires_at IS NULL OR expires_at > NOW())');
    }
    const limit = Math.max(1, Math.min(200, filter.limit ?? 100));
    params.push(limit);

    const res = await this.pool.query(
      `SELECT * FROM memory_entries
       WHERE ${where.join(' AND ')}
       ORDER BY updated_at DESC
       LIMIT $${params.length}`,
      params,
    );
    return res.rows.map(mapEntryRow);
  }

  async getEntryById(entryId: string): Promise<MemoryEntryDetailDTO | null> {
    const res = await this.pool.query('SELECT * FROM memory_entries WHERE id = $1', [entryId]);
    if (res.rows.length === 0) return null;
    const dto = mapEntryRow(res.rows[0]);
    const histRes = await this.pool.query(
      `SELECT * FROM memory_entry_history
       WHERE entry_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [entryId],
    );
    return {
      ...dto,
      history: histRes.rows.map(mapHistoryRow),
      safeContextPreview: JSON.stringify(dto.content),
    };
  }

  async createEntry(input: CreateMemoryEntryRecord): Promise<MemoryEntryDetailDTO> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `INSERT INTO memory_entries (
          user_id, project_id, scope, category, memory_key, content,
          source_conversation_id, source_message_id, status, confidence,
          is_sensitive, sensitive_consent_granted, untrusted_flag, untrusted_patterns,
          keywords, content_hash, expires_at, last_confirmed_at, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,NOW(),NOW(),NOW()
        )
        RETURNING *`,
        [
          input.userId,
          input.projectId,
          input.scope,
          input.category,
          input.memoryKey,
          input.content,
          input.sourceConversationId,
          input.sourceMessageId,
          input.status,
          input.confidence,
          input.isSensitive,
          input.sensitiveConsentGranted,
          input.untrustedFlag,
          JSON.stringify(input.untrustedPatterns),
          JSON.stringify(input.keywords),
          input.contentHash,
          input.expiresAt,
        ],
      );
      const entry = mapEntryRow(res.rows[0]);
      await client.query(
        `INSERT INTO memory_entry_history (
          entry_id, user_id, action, previous_content, new_content,
          previous_status, new_status, reason, actor_user_id
        ) VALUES ($1,$2,'created',NULL,$3,NULL,$4,$5,$6)`,
        [entry.id, input.userId, input.content, input.status, input.historyReason, input.actorUserId],
      );
      await client.query('COMMIT');
      return (await this.getEntryById(entry.id))!;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateEntry(
    entryId: string,
    userId: string,
    patch: UpdateMemoryEntryRecord,
  ): Promise<MemoryEntryDetailDTO | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const existingRes = await client.query(
        'SELECT * FROM memory_entries WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [entryId, userId],
      );
      if (existingRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return null;
      }
      const existing = existingRes.rows[0];
      const prevContent = String(existing.content);
      const prevStatus = String(existing.status);

      const nextKey = patch.memoryKey ?? String(existing.memory_key);
      const nextContent = patch.content ?? prevContent;
      const nextScope = patch.scope ?? String(existing.scope);
      const nextCategory = patch.category ?? String(existing.category);
      const nextProjectId = patch.projectId !== undefined ? patch.projectId : existing.project_id;
      const nextStatus = patch.status ?? prevStatus;
      const nextConfidence = patch.confidence ?? Number(existing.confidence);
      const nextSensitive = patch.isSensitive ?? Boolean(existing.is_sensitive);
      const nextConsent = patch.sensitiveConsentGranted ?? Boolean(existing.sensitive_consent_granted);
      const nextUntrusted = patch.untrustedFlag ?? Boolean(existing.untrusted_flag);
      const nextPatterns = patch.untrustedPatterns ?? toStringArray(existing.untrusted_patterns);
      const nextKeywords = patch.keywords ?? toStringArray(existing.keywords);
      const nextHash = patch.contentHash ?? String(existing.content_hash ?? '');
      const nextExpiresAt = patch.expiresAt !== undefined ? patch.expiresAt : existing.expires_at;
      const nextConfirmedAt = patch.lastConfirmedAt ?? existing.last_confirmed_at;
      const nextSupersededBy = patch.supersededById !== undefined ? patch.supersededById : existing.superseded_by_id;
      const nextContradictionGroup =
        patch.contradictionGroupId !== undefined ? patch.contradictionGroupId : existing.contradiction_group_id;

      await client.query(
        `UPDATE memory_entries SET
          memory_key = $3,
          content = $4,
          scope = $5,
          category = $6,
          project_id = $7,
          status = $8,
          confidence = $9,
          is_sensitive = $10,
          sensitive_consent_granted = $11,
          untrusted_flag = $12,
          untrusted_patterns = $13::jsonb,
          keywords = $14::jsonb,
          content_hash = $15,
          expires_at = $16,
          last_confirmed_at = $17,
          superseded_by_id = $18,
          contradiction_group_id = $19,
          updated_at = NOW()
        WHERE id = $1 AND user_id = $2`,
        [
          entryId,
          userId,
          nextKey,
          nextContent,
          nextScope,
          nextCategory,
          nextProjectId,
          nextStatus,
          nextConfidence,
          nextSensitive,
          nextConsent,
          nextUntrusted,
          JSON.stringify(nextPatterns),
          JSON.stringify(nextKeywords),
          nextHash,
          nextExpiresAt,
          nextConfirmedAt,
          nextSupersededBy,
          nextContradictionGroup,
        ],
      );

      await client.query(
        `INSERT INTO memory_entry_history (
          entry_id, user_id, action, previous_content, new_content,
          previous_status, new_status, reason, actor_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          entryId,
          userId,
          patch.historyAction,
          prevContent,
          nextContent,
          prevStatus,
          nextStatus,
          patch.historyReason,
          patch.actorUserId,
        ],
      );

      await client.query('COMMIT');
      return this.getEntryById(entryId);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteEntry(entryId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM memory_entries WHERE id = $1 AND user_id = $2',
      [entryId, userId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async clearUserMemory(userId: string): Promise<{ deletedEntries: number; deletedProjects: number }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const eRes = await client.query('DELETE FROM memory_entries WHERE user_id = $1', [userId]);
      const pRes = await client.query('DELETE FROM memory_projects WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM memory_contradictions WHERE user_id = $1', [userId]);
      await client.query('COMMIT');
      return {
        deletedEntries: eRes.rowCount ?? 0,
        deletedProjects: pRes.rowCount ?? 0,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listProjects(userId: string): Promise<MemoryProjectDTO[]> {
    const res = await this.pool.query(
      `SELECT p.*, COUNT(e.id)::int AS entry_count
       FROM memory_projects p
       LEFT JOIN memory_entries e ON e.project_id = p.id AND e.user_id = p.user_id
       WHERE p.user_id = $1
       GROUP BY p.id
       ORDER BY p.updated_at DESC`,
      [userId],
    );
    return res.rows.map(mapProjectRow);
  }

  async getProjectById(projectId: string): Promise<MemoryProjectDTO | null> {
    const res = await this.pool.query(
      `SELECT p.*, COUNT(e.id)::int AS entry_count
       FROM memory_projects p
       LEFT JOIN memory_entries e ON e.project_id = p.id
       WHERE p.id = $1
       GROUP BY p.id`,
      [projectId],
    );
    if (res.rows.length === 0) return null;
    return mapProjectRow(res.rows[0]);
  }

  async createProject(input: CreateMemoryProjectRecord): Promise<MemoryProjectDTO> {
    const res = await this.pool.query(
      `INSERT INTO memory_projects (
        user_id, name, goals, tech_stack, architecture_decisions,
        current_stage, completed_tasks, remaining_tasks, constraints, change_history
      ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb)
      RETURNING *, 0::int AS entry_count`,
      [
        input.userId,
        input.name,
        input.goals,
        JSON.stringify(input.techStack),
        JSON.stringify(input.architectureDecisions),
        input.currentStage,
        JSON.stringify(input.completedTasks),
        JSON.stringify(input.remainingTasks),
        JSON.stringify(input.constraints),
        JSON.stringify(input.changeHistory),
      ],
    );
    return mapProjectRow(res.rows[0]);
  }

  async updateProject(
    projectId: string,
    userId: string,
    patch: UpdateMemoryProjectRecord,
  ): Promise<MemoryProjectDTO | null> {
    const existingRes = await this.pool.query(
      'SELECT * FROM memory_projects WHERE id = $1 AND user_id = $2',
      [projectId, userId],
    );
    if (existingRes.rows.length === 0) return null;
    const ex = existingRes.rows[0];
    const currentHistory = Array.isArray(ex.change_history) ? ex.change_history : [];
    const nextHistory = patch.changeEntry ? [...currentHistory, patch.changeEntry] : currentHistory;

    await this.pool.query(
      `UPDATE memory_projects SET
        name = $3,
        goals = $4,
        tech_stack = $5::jsonb,
        architecture_decisions = $6::jsonb,
        current_stage = $7,
        completed_tasks = $8::jsonb,
        remaining_tasks = $9::jsonb,
        constraints = $10::jsonb,
        change_history = $11::jsonb,
        updated_at = NOW()
      WHERE id = $1 AND user_id = $2`,
      [
        projectId,
        userId,
        patch.name ?? String(ex.name),
        patch.goals ?? String(ex.goals ?? ''),
        JSON.stringify(patch.techStack ?? toStringArray(ex.tech_stack)),
        JSON.stringify(patch.architectureDecisions ?? toStringArray(ex.architecture_decisions)),
        patch.currentStage ?? String(ex.current_stage ?? ''),
        JSON.stringify(patch.completedTasks ?? toStringArray(ex.completed_tasks)),
        JSON.stringify(patch.remainingTasks ?? toStringArray(ex.remaining_tasks)),
        JSON.stringify(patch.constraints ?? toStringArray(ex.constraints)),
        JSON.stringify(nextHistory),
      ],
    );
    return this.getProjectById(projectId);
  }

  async deleteProject(
    projectId: string,
    userId: string,
  ): Promise<{ deleted: boolean; deletedEntries: number }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const eRes = await client.query(
        'DELETE FROM memory_entries WHERE project_id = $1 AND user_id = $2',
        [projectId, userId],
      );
      const pRes = await client.query(
        'DELETE FROM memory_projects WHERE id = $1 AND user_id = $2',
        [projectId, userId],
      );
      await client.query('COMMIT');
      return {
        deleted: (pRes.rowCount ?? 0) > 0,
        deletedEntries: eRes.rowCount ?? 0,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteProjectMemories(projectId: string, userId: string): Promise<number> {
    const res = await this.pool.query(
      'DELETE FROM memory_entries WHERE project_id = $1 AND user_id = $2',
      [projectId, userId],
    );
    return res.rowCount ?? 0;
  }

  async listContradictions(userId: string): Promise<MemoryContradictionDTO[]> {
    const res = await this.pool.query(
      `SELECT * FROM memory_contradictions
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [userId],
    );
    return res.rows.map(mapContradictionRow);
  }

  async getContradictionById(id: string): Promise<MemoryContradictionDTO | null> {
    const res = await this.pool.query('SELECT * FROM memory_contradictions WHERE id = $1', [id]);
    if (res.rows.length === 0) return null;
    return mapContradictionRow(res.rows[0]);
  }

  async createContradiction(input: {
    userId: string;
    projectId: string | null;
    entryAId: string;
    entryBId: string;
    topic: string;
    reason: string;
  }): Promise<MemoryContradictionDTO> {
    const existing = await this.pool.query(
      `SELECT * FROM memory_contradictions
       WHERE user_id = $1 AND status = 'open'
         AND ((entry_a_id = $2 AND entry_b_id = $3) OR (entry_a_id = $3 AND entry_b_id = $2))
       LIMIT 1`,
      [input.userId, input.entryAId, input.entryBId],
    );
    if (existing.rows.length > 0) return mapContradictionRow(existing.rows[0]);

    const res = await this.pool.query(
      `INSERT INTO memory_contradictions (
        user_id, project_id, entry_a_id, entry_b_id, topic, reason, status
      ) VALUES ($1,$2,$3,$4,$5,$6,'open')
      RETURNING *`,
      [input.userId, input.projectId, input.entryAId, input.entryBId, input.topic, input.reason],
    );
    return mapContradictionRow(res.rows[0]);
  }

  async resolveContradiction(
    id: string,
    userId: string,
    patch: { status: MemoryContradictionStatus; resolutionNote: string; resolvedByUserId: string },
  ): Promise<MemoryContradictionDTO | null> {
    const res = await this.pool.query(
      `UPDATE memory_contradictions SET
        status = $3,
        resolution_note = $4,
        resolved_by_user_id = $5,
        updated_at = NOW()
      WHERE id = $1 AND user_id = $2
      RETURNING *`,
      [id, userId, patch.status, patch.resolutionNote, patch.resolvedByUserId],
    );
    if (res.rows.length === 0) return null;
    return mapContradictionRow(res.rows[0]);
  }
}
