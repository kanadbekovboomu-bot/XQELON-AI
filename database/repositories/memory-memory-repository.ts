/**
 * In-memory implementation of MemoryRepository for tests and non-PG dev fallback.
 */

import crypto from 'node:crypto';
import {
  ALL_MEMORY_CATEGORIES,
  type MemoryContradictionDTO,
  type MemoryContradictionStatus,
  type MemoryEntryDTO,
  type MemoryEntryDetailDTO,
  type MemoryHistoryEntryDTO,
  type MemoryProjectDTO,
  type MemoryUserSettingsDTO,
} from '../../shared/memory-types.ts';
import type {
  CreateMemoryEntryRecord,
  CreateMemoryProjectRecord,
  ListMemoryEntriesFilter,
  MemoryRepository,
  UpdateMemoryEntryRecord,
  UpdateMemoryProjectRecord,
} from './memory-contracts.ts';

function defaultSettings(userId: string): MemoryUserSettingsDTO {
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

export class InMemoryMemoryRepository implements MemoryRepository {
  private readonly settings = new Map<string, MemoryUserSettingsDTO>();
  private readonly projects = new Map<string, MemoryProjectDTO>();
  private readonly entries = new Map<string, MemoryEntryDTO & { contentHash: string }>();
  private readonly history = new Map<string, MemoryHistoryEntryDTO[]>();
  private readonly contradictions = new Map<string, MemoryContradictionDTO>();

  async getSettings(userId: string): Promise<MemoryUserSettingsDTO> {
    const existing = this.settings.get(userId);
    if (existing) return { ...existing, enabledCategories: [...existing.enabledCategories] };
    return defaultSettings(userId);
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
    const current = await this.getSettings(userId);
    const next: MemoryUserSettingsDTO = {
      ...current,
      ...patch,
      enabledCategories: patch.enabledCategories
        ? [...patch.enabledCategories]
        : [...current.enabledCategories],
      userId,
      updatedAt: new Date().toISOString(),
    };
    this.settings.set(userId, next);
    return { ...next, enabledCategories: [...next.enabledCategories] };
  }

  private toDto(row: MemoryEntryDTO & { contentHash: string }): MemoryEntryDTO {
    const { contentHash: _ignored, ...dto } = row;
    return {
      ...dto,
      keywords: [...dto.keywords],
      untrustedPatterns: [...dto.untrustedPatterns],
    };
  }

  async listEntries(filter: ListMemoryEntriesFilter): Promise<MemoryEntryDTO[]> {
    const nowMs = Date.now();
    const limit = Math.max(1, Math.min(200, filter.limit ?? 100));
    const list: MemoryEntryDTO[] = [];
    for (const row of this.entries.values()) {
      if (row.userId !== filter.userId) continue;
      if (filter.scope && row.scope !== filter.scope) continue;
      if (filter.category && row.category !== filter.category) continue;
      if (filter.projectId && row.projectId !== filter.projectId) continue;
      if (filter.status && row.status !== filter.status) continue;
      if (!filter.includeExpired && row.expiresAt && new Date(row.expiresAt).getTime() <= nowMs) {
        continue;
      }
      list.push(this.toDto(row));
    }
    list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return list.slice(0, limit);
  }

  async getEntryById(entryId: string): Promise<MemoryEntryDetailDTO | null> {
    const row = this.entries.get(entryId);
    if (!row) return null;
    const dto = this.toDto(row);
    const hist = [...(this.history.get(entryId) ?? [])].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    return {
      ...dto,
      history: hist,
      safeContextPreview: JSON.stringify(dto.content),
    };
  }

  async createEntry(input: CreateMemoryEntryRecord): Promise<MemoryEntryDetailDTO> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const row: MemoryEntryDTO & { contentHash: string } = {
      id,
      userId: input.userId,
      projectId: input.projectId,
      scope: input.scope,
      category: input.category,
      memoryKey: input.memoryKey,
      content: input.content,
      sourceConversationId: input.sourceConversationId,
      sourceMessageId: input.sourceMessageId,
      status: input.status,
      confidence: input.confidence,
      isSensitive: input.isSensitive,
      sensitiveConsentGranted: input.sensitiveConsentGranted,
      untrustedFlag: input.untrustedFlag,
      untrustedPatterns: [...input.untrustedPatterns],
      keywords: [...input.keywords],
      contentHash: input.contentHash,
      expiresAt: input.expiresAt,
      lastConfirmedAt: now,
      supersededById: null,
      contradictionGroupId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.entries.set(id, row);
    this.history.set(id, [
      {
        id: crypto.randomUUID(),
        entryId: id,
        userId: input.userId,
        action: 'created',
        previousContent: null,
        newContent: input.content,
        previousStatus: null,
        newStatus: input.status,
        reason: input.historyReason,
        actorUserId: input.actorUserId,
        createdAt: now,
      },
    ]);
    return (await this.getEntryById(id))!;
  }

  async updateEntry(
    entryId: string,
    userId: string,
    patch: UpdateMemoryEntryRecord,
  ): Promise<MemoryEntryDetailDTO | null> {
    const existing = this.entries.get(entryId);
    if (!existing || existing.userId !== userId) return null;

    const now = new Date().toISOString();
    const prevContent = existing.content;
    const prevStatus = existing.status;

    const next: MemoryEntryDTO & { contentHash: string } = {
      ...existing,
      memoryKey: patch.memoryKey ?? existing.memoryKey,
      content: patch.content ?? existing.content,
      scope: patch.scope ?? existing.scope,
      category: patch.category ?? existing.category,
      projectId: patch.projectId !== undefined ? patch.projectId : existing.projectId,
      status: patch.status ?? existing.status,
      confidence: patch.confidence ?? existing.confidence,
      isSensitive: patch.isSensitive ?? existing.isSensitive,
      sensitiveConsentGranted:
        patch.sensitiveConsentGranted ?? existing.sensitiveConsentGranted,
      untrustedFlag: patch.untrustedFlag ?? existing.untrustedFlag,
      untrustedPatterns: patch.untrustedPatterns ?? existing.untrustedPatterns,
      keywords: patch.keywords ?? existing.keywords,
      contentHash: patch.contentHash ?? existing.contentHash,
      expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : existing.expiresAt,
      lastConfirmedAt: patch.lastConfirmedAt ?? existing.lastConfirmedAt,
      supersededById:
        patch.supersededById !== undefined ? patch.supersededById : existing.supersededById,
      contradictionGroupId:
        patch.contradictionGroupId !== undefined
          ? patch.contradictionGroupId
          : existing.contradictionGroupId,
      updatedAt: now,
    };
    this.entries.set(entryId, next);

    const hist = this.history.get(entryId) ?? [];
    hist.push({
      id: crypto.randomUUID(),
      entryId,
      userId,
      action: patch.historyAction,
      previousContent: prevContent,
      newContent: next.content,
      previousStatus: prevStatus,
      newStatus: next.status,
      reason: patch.historyReason,
      actorUserId: patch.actorUserId,
      createdAt: now,
    });
    this.history.set(entryId, hist);
    return this.getEntryById(entryId);
  }

  async deleteEntry(entryId: string, userId: string): Promise<boolean> {
    const existing = this.entries.get(entryId);
    if (!existing || existing.userId !== userId) return false;
    this.entries.delete(entryId);
    this.history.delete(entryId);
    for (const [cid, c] of this.contradictions.entries()) {
      if (c.entryAId === entryId || c.entryBId === entryId) {
        this.contradictions.delete(cid);
      }
    }
    return true;
  }

  async clearUserMemory(userId: string): Promise<{ deletedEntries: number; deletedProjects: number }> {
    let deletedEntries = 0;
    for (const [id, row] of this.entries.entries()) {
      if (row.userId === userId) {
        this.entries.delete(id);
        this.history.delete(id);
        deletedEntries += 1;
      }
    }
    let deletedProjects = 0;
    for (const [id, proj] of this.projects.entries()) {
      if (proj.userId === userId) {
        this.projects.delete(id);
        deletedProjects += 1;
      }
    }
    for (const [cid, c] of this.contradictions.entries()) {
      if (c.userId === userId) {
        this.contradictions.delete(cid);
      }
    }
    return { deletedEntries, deletedProjects };
  }

  async listProjects(userId: string): Promise<MemoryProjectDTO[]> {
    const result: MemoryProjectDTO[] = [];
    for (const p of this.projects.values()) {
      if (p.userId !== userId) continue;
      let count = 0;
      for (const e of this.entries.values()) {
        if (e.userId === userId && e.projectId === p.id) count += 1;
      }
      result.push({ ...p, entryCount: count });
    }
    result.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return result;
  }

  async getProjectById(projectId: string): Promise<MemoryProjectDTO | null> {
    const p = this.projects.get(projectId);
    if (!p) return null;
    let count = 0;
    for (const e of this.entries.values()) {
      if (e.projectId === projectId) count += 1;
    }
    return { ...p, entryCount: count };
  }

  async createProject(input: CreateMemoryProjectRecord): Promise<MemoryProjectDTO> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const project: MemoryProjectDTO = {
      id,
      userId: input.userId,
      name: input.name,
      goals: input.goals,
      techStack: [...input.techStack],
      architectureDecisions: [...input.architectureDecisions],
      currentStage: input.currentStage,
      completedTasks: [...input.completedTasks],
      remainingTasks: [...input.remainingTasks],
      constraints: [...input.constraints],
      changeHistory: [...input.changeHistory],
      entryCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.projects.set(id, project);
    return { ...project };
  }

  async updateProject(
    projectId: string,
    userId: string,
    patch: UpdateMemoryProjectRecord,
  ): Promise<MemoryProjectDTO | null> {
    const existing = this.projects.get(projectId);
    if (!existing || existing.userId !== userId) return null;
    const next: MemoryProjectDTO = {
      ...existing,
      name: patch.name ?? existing.name,
      goals: patch.goals ?? existing.goals,
      techStack: patch.techStack ? [...patch.techStack] : [...existing.techStack],
      architectureDecisions: patch.architectureDecisions
        ? [...patch.architectureDecisions]
        : [...existing.architectureDecisions],
      currentStage: patch.currentStage ?? existing.currentStage,
      completedTasks: patch.completedTasks
        ? [...patch.completedTasks]
        : [...existing.completedTasks],
      remainingTasks: patch.remainingTasks
        ? [...patch.remainingTasks]
        : [...existing.remainingTasks],
      constraints: patch.constraints ? [...patch.constraints] : [...existing.constraints],
      changeHistory: patch.changeEntry
        ? [...existing.changeHistory, patch.changeEntry]
        : [...existing.changeHistory],
      updatedAt: new Date().toISOString(),
    };
    this.projects.set(projectId, next);
    return this.getProjectById(projectId);
  }

  async deleteProject(
    projectId: string,
    userId: string,
  ): Promise<{ deleted: boolean; deletedEntries: number }> {
    const existing = this.projects.get(projectId);
    if (!existing || existing.userId !== userId) return { deleted: false, deletedEntries: 0 };
    const deletedEntries = await this.deleteProjectMemories(projectId, userId);
    this.projects.delete(projectId);
    return { deleted: true, deletedEntries };
  }

  async deleteProjectMemories(projectId: string, userId: string): Promise<number> {
    let count = 0;
    for (const [id, e] of this.entries.entries()) {
      if (e.userId === userId && e.projectId === projectId) {
        this.entries.delete(id);
        this.history.delete(id);
        count += 1;
      }
    }
    for (const [cid, c] of this.contradictions.entries()) {
      if (c.userId === userId && c.projectId === projectId) {
        this.contradictions.delete(cid);
      }
    }
    return count;
  }

  async listContradictions(userId: string): Promise<MemoryContradictionDTO[]> {
    return Array.from(this.contradictions.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async getContradictionById(id: string): Promise<MemoryContradictionDTO | null> {
    const c = this.contradictions.get(id);
    return c ? { ...c } : null;
  }

  async createContradiction(input: {
    userId: string;
    projectId: string | null;
    entryAId: string;
    entryBId: string;
    topic: string;
    reason: string;
  }): Promise<MemoryContradictionDTO> {
    for (const existing of this.contradictions.values()) {
      if (
        existing.userId === input.userId &&
        existing.status === 'open' &&
        ((existing.entryAId === input.entryAId && existing.entryBId === input.entryBId) ||
          (existing.entryAId === input.entryBId && existing.entryBId === input.entryAId))
      ) {
        return { ...existing };
      }
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const dto: MemoryContradictionDTO = {
      id,
      userId: input.userId,
      projectId: input.projectId,
      entryAId: input.entryAId,
      entryBId: input.entryBId,
      topic: input.topic,
      reason: input.reason,
      status: 'open',
      resolutionNote: null,
      resolvedByUserId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.contradictions.set(id, dto);
    return { ...dto };
  }

  async resolveContradiction(
    id: string,
    userId: string,
    patch: { status: MemoryContradictionStatus; resolutionNote: string; resolvedByUserId: string },
  ): Promise<MemoryContradictionDTO | null> {
    const existing = this.contradictions.get(id);
    if (!existing || existing.userId !== userId) return null;
    const next: MemoryContradictionDTO = {
      ...existing,
      status: patch.status,
      resolutionNote: patch.resolutionNote,
      resolvedByUserId: patch.resolvedByUserId,
      updatedAt: new Date().toISOString(),
    };
    this.contradictions.set(id, next);
    return { ...next };
  }
}
