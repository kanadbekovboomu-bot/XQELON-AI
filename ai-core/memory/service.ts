/**
 * Central MemorySystemService for XQELON AI (Stage 6).
 *
 * Coordinates:
 * - Privacy & consent enforcement (default OFF for long-term/project memory)
 * - Secret blocking & sensitive-data consent gating
 * - Prompt-injection detection & safe untrusted data framing
 * - Per-user search cache invalidation on EVERY mutation/deletion
 * - Consolidation (dedup, contradictions, expiration)
 * - Safe technical logging (NEVER logs private memory contents)
 */

import type {
  MemoryCategory,
  MemoryConsolidationReportDTO,
  MemoryContradictionDTO,
  MemoryEntryDetailDTO,
  MemoryProjectDTO,
  MemoryScope,
  MemorySearchResponseDTO,
  MemoryUserSettingsDTO,
  ShortTermContextDTO,
} from '../../shared/memory-types.ts';
import type { MemoryRepository } from '../../database/repositories/memory-contracts.ts';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import type { SystemLogger } from '../../backend/logger.ts';
import { AppError } from '../../backend/errors.ts';
import { analyzeMemoryConsolidation } from './consolidation-engine.ts';
import {
  computeContentHash,
  extractKeywords,
  formatUntrustedMemoryDataBlock,
  inspectMemorySafety,
  isWorthPersisting,
} from './privacy-guard.ts';
import { searchMemoryEntries } from './retrieval-engine.ts';
import { buildShortTermContext } from './short-term-memory.ts';

export interface CreateMemoryEntryInput {
  userId: string;
  projectId?: string | null;
  scope: MemoryScope;
  category: MemoryCategory;
  memoryKey: string;
  content: string;
  sourceConversationId?: string | null;
  sourceMessageId?: string | null;
  confidence?: number;
  expiresAt?: string | null;
  explicitSensitiveConsent?: boolean;
  requestId?: string;
}

export interface UpdateMemoryEntryInput {
  memoryKey?: string;
  content?: string;
  scope?: MemoryScope;
  category?: MemoryCategory;
  projectId?: string | null;
  confidence?: number;
  expiresAt?: string | null;
  confirm?: boolean;
  explicitSensitiveConsent?: boolean;
  reason?: string;
  requestId?: string;
}

export class MemorySystemService {
  private readonly repository: MemoryRepository;
  private readonly workspaceRepository: WorkspaceRepository;
  private readonly logger?: SystemLogger;
  // Derived in-memory search cache strictly scoped per userId and immediately purged on any mutation/deletion
  private readonly searchCache = new Map<string, Map<string, MemorySearchResponseDTO>>();

  constructor(options: {
    repository: MemoryRepository;
    workspaceRepository: WorkspaceRepository;
    logger?: SystemLogger;
  }) {
    this.repository = options.repository;
    this.workspaceRepository = options.workspaceRepository;
    this.logger = options.logger;
  }

  private invalidateUserCache(userId: string): void {
    this.searchCache.delete(userId);
  }

  private async safeAuditLog(
    category: string,
    message: string,
    userId: string,
    metadata: Record<string, unknown>,
    requestId?: string,
  ): Promise<void> {
    if (!this.logger) return;
    // STRICT PRIVACY INVARIANT: Never pass raw memory content into technical logs!
    await this.logger.log({
      level: 'info',
      category,
      message,
      userId,
      requestId,
      metadata,
    });
  }

  async getSettings(userId: string): Promise<MemoryUserSettingsDTO> {
    return this.repository.getSettings(userId);
  }

  async updateSettings(
    userId: string,
    patch: Partial<
      Pick<
        MemoryUserSettingsDTO,
        | 'memoryEnabled'
        | 'shortTermEnabled'
        | 'longTermEnabled'
        | 'projectMemoryEnabled'
        | 'allowSensitiveMemory'
        | 'enabledCategories'
        | 'defaultTtlHours'
      >
    > & { grantConsent?: boolean },
    requestId?: string,
  ): Promise<MemoryUserSettingsDTO> {
    const current = await this.repository.getSettings(userId);
    const wantsLongTermOrProject =
      (patch.memoryEnabled === true &&
        (patch.longTermEnabled ?? current.longTermEnabled ||
          patch.projectMemoryEnabled ?? current.projectMemoryEnabled)) ||
      patch.longTermEnabled === true ||
      patch.projectMemoryEnabled === true;

    let consentAcceptedAt = current.consentAcceptedAt;
    if (patch.grantConsent === true) {
      consentAcceptedAt = new Date().toISOString();
    } else if (patch.grantConsent === false) {
      consentAcceptedAt = null;
    }

    if (wantsLongTermOrProject && !consentAcceptedAt) {
      throw new AppError(
        403,
        'MEMORY_CONSENT_REQUIRED',
        'Для включения долгосрочной или проектной памяти требуется явное согласие пользователя (grantConsent=true).',
      );
    }

    const updated = await this.repository.upsertSettings(userId, {
      memoryEnabled: patch.memoryEnabled ?? current.memoryEnabled,
      shortTermEnabled: patch.shortTermEnabled ?? current.shortTermEnabled,
      longTermEnabled:
        patch.grantConsent === false
          ? false
          : (patch.longTermEnabled ?? current.longTermEnabled),
      projectMemoryEnabled:
        patch.grantConsent === false
          ? false
          : (patch.projectMemoryEnabled ?? current.projectMemoryEnabled),
      allowSensitiveMemory:
        patch.grantConsent === false
          ? false
          : (patch.allowSensitiveMemory ?? current.allowSensitiveMemory),
      consentAcceptedAt,
      enabledCategories: patch.enabledCategories ?? current.enabledCategories,
      defaultTtlHours: patch.defaultTtlHours ?? current.defaultTtlHours,
    });

    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.settings_updated',
      'Обновлены настройки приватности памяти пользователя.',
      userId,
      {
        memoryEnabled: updated.memoryEnabled,
        longTermEnabled: updated.longTermEnabled,
        projectMemoryEnabled: updated.projectMemoryEnabled,
      },
      requestId,
    );
    return updated;
  }

  async createEntry(input: CreateMemoryEntryInput): Promise<MemoryEntryDetailDTO> {
    const settings = await this.repository.getSettings(input.userId);
    if (!settings.memoryEnabled) {
      throw new AppError(
        403,
        'MEMORY_DISABLED',
        'Память пользователя отключена. Включите память в разделе «Приватность и согласие».',
      );
    }
    if (input.scope === 'session' && !settings.shortTermEnabled) {
      throw new AppError(403, 'SHORT_TERM_DISABLED', 'Временная (short-term) память отключена.');
    }
    if ((input.scope === 'user' || input.scope === 'global') && !settings.longTermEnabled) {
      throw new AppError(
        403,
        'LONG_TERM_DISABLED',
        'Долгосрочная память отключена в настройках пользователя.',
      );
    }
    if (input.scope === 'project' && !settings.projectMemoryEnabled) {
      throw new AppError(
        403,
        'PROJECT_MEMORY_DISABLED',
        'Проектная память отключена в настройках пользователя.',
      );
    }
    if (!settings.enabledCategories.includes(input.category)) {
      throw new AppError(
        403,
        'CATEGORY_DISABLED',
        `Категория памяти «${input.category}» отключена пользователем.`,
      );
    }

    const worth = isWorthPersisting(input.content, input.category);
    if (!worth.worth) {
      throw new AppError(400, 'MEMORY_LOW_VALUE', worth.reason ?? 'Запись не подходит для сохранения.');
    }

    const safety = inspectMemorySafety(`${input.memoryKey}\n${input.content}`);
    if (!safety.allowed) {
      await this.safeAuditLog(
        'memory.secret_blocked',
        'Попытка сохранения секретных или платёжных данных в память заблокирована.',
        input.userId,
        { blockedCategory: safety.blockedCategory },
        input.requestId,
      );
      throw new AppError(
        400,
        'SECRET_BLOCKED',
        safety.blockedReason ?? 'Сохранение секретов и платёжных данных запрещено.',
      );
    }

    const sensitiveConsentGranted = Boolean(
      safety.isSensitive && (input.explicitSensitiveConsent === true || settings.allowSensitiveMemory),
    );
    if (safety.isSensitive && !sensitiveConsentGranted) {
      throw new AppError(
        403,
        'SENSITIVE_CONSENT_REQUIRED',
        `Обнаружены чувствительные данные (${safety.sensitiveReasons.join(', ')}). Требуется явное разрешение пользователя.`,
      );
    }

    if (input.projectId) {
      const project = await this.repository.getProjectById(input.projectId);
      if (!project || project.userId !== input.userId) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', 'Проект памяти не найден или недоступен.');
      }
    }

    const keywords = extractKeywords(`${input.memoryKey} ${input.content}`);
    const contentHash = computeContentHash(input.content);
    let expiresAt = input.expiresAt ?? null;
    if (!expiresAt && (input.scope === 'session' || input.category === 'temporary')) {
      expiresAt = new Date(Date.now() + settings.defaultTtlHours * 3600 * 1000).toISOString();
    }

    const created = await this.repository.createEntry({
      userId: input.userId,
      projectId: input.projectId ?? null,
      scope: input.scope,
      category: input.category,
      memoryKey: input.memoryKey.trim(),
      content: input.content.trim(),
      sourceConversationId: input.sourceConversationId ?? null,
      sourceMessageId: input.sourceMessageId ?? null,
      status: 'active',
      confidence: Math.max(0.1, Math.min(1, input.confidence ?? 0.8)),
      isSensitive: safety.isSensitive,
      sensitiveConsentGranted,
      untrustedFlag: safety.untrustedFlag,
      untrustedPatterns: safety.untrustedPatterns,
      keywords,
      contentHash,
      expiresAt,
      actorUserId: input.userId,
      historyReason: safety.untrustedFlag
        ? 'Запись сохранена как недоверенные данные (обнаружены маркеры инструкций).'
        : 'Создана пользователем.',
    });

    // Check contradictions against existing active entries (never silently overwrite!)
    const allEntries = await this.repository.listEntries({
      userId: input.userId,
      includeExpired: false,
      limit: 200,
    });
    const analysis = analyzeMemoryConsolidation({ entries: allEntries });
    for (const c of analysis.contradictions) {
      if (c.entryAId === created.id || c.entryBId === created.id) {
        await this.repository.createContradiction({
          userId: input.userId,
          projectId: c.projectId,
          entryAId: c.entryAId,
          entryBId: c.entryBId,
          topic: c.topic,
          reason: c.reason,
        });
        await this.repository.updateEntry(c.entryAId, input.userId, {
          status: 'contradicted',
          historyAction: 'contradicted',
          historyReason: c.reason,
          actorUserId: input.userId,
        });
        await this.repository.updateEntry(c.entryBId, input.userId, {
          status: 'contradicted',
          historyAction: 'contradicted',
          historyReason: c.reason,
          actorUserId: input.userId,
        });
      }
    }

    this.invalidateUserCache(input.userId);
    await this.safeAuditLog(
      'memory.entry_created',
      'Создана запись в системе памяти.',
      input.userId,
      {
        entryId: created.id,
        scope: created.scope,
        category: created.category,
        untrustedFlag: created.untrustedFlag,
      },
      input.requestId,
    );
    return (await this.repository.getEntryById(created.id))!;
  }

  async updateEntry(
    entryId: string,
    userId: string,
    input: UpdateMemoryEntryInput,
  ): Promise<MemoryEntryDetailDTO> {
    const existing = await this.repository.getEntryById(entryId);
    if (!existing) throw new AppError(404, 'MEMORY_NOT_FOUND', 'Запись памяти не найдена.');
    if (existing.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для изменения этой записи памяти.');
    }

    const nextKey = input.memoryKey !== undefined ? input.memoryKey.trim() : existing.memoryKey;
    const nextContent = input.content !== undefined ? input.content.trim() : existing.content;
    const safety = inspectMemorySafety(`${nextKey}\n${nextContent}`);
    if (!safety.allowed) {
      throw new AppError(
        400,
        'SECRET_BLOCKED',
        safety.blockedReason ?? 'Сохранение секретов и платёжных данных запрещено.',
      );
    }

    const settings = await this.repository.getSettings(userId);
    const sensitiveConsentGranted = Boolean(
      safety.isSensitive &&
        (existing.sensitiveConsentGranted ||
          input.explicitSensitiveConsent === true ||
          settings.allowSensitiveMemory),
    );
    if (safety.isSensitive && !sensitiveConsentGranted) {
      throw new AppError(
        403,
        'SENSITIVE_CONSENT_REQUIRED',
        'Для сохранения чувствительных данных требуется явное согласие пользователя.',
      );
    }

    const updated = await this.repository.updateEntry(entryId, userId, {
      memoryKey: nextKey,
      content: nextContent,
      scope: input.scope,
      category: input.category,
      projectId: input.projectId,
      confidence: input.confidence,
      expiresAt: input.expiresAt,
      isSensitive: safety.isSensitive,
      sensitiveConsentGranted,
      untrustedFlag: safety.untrustedFlag,
      untrustedPatterns: safety.untrustedPatterns,
      keywords: extractKeywords(`${nextKey} ${nextContent}`),
      contentHash: computeContentHash(nextContent),
      lastConfirmedAt: input.confirm ? new Date().toISOString() : undefined,
      historyAction: input.confirm && input.content === undefined ? 'confirmed' : 'updated',
      historyReason: input.reason?.trim() || (input.confirm ? 'Подтверждено пользователем.' : 'Отредактировано пользователем.'),
      actorUserId: userId,
    });
    if (!updated) throw new AppError(404, 'MEMORY_NOT_FOUND', 'Запись памяти не найдена.');

    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.entry_updated',
      'Обновлена запись в системе памяти.',
      userId,
      { entryId },
      input.requestId,
    );
    return updated;
  }

  async deleteEntry(entryId: string, userId: string, requestId?: string): Promise<void> {
    const existing = await this.repository.getEntryById(entryId);
    if (!existing) throw new AppError(404, 'MEMORY_NOT_FOUND', 'Запись памяти не найдена.');
    if (existing.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для удаления этой записи памяти.');
    }
    await this.repository.deleteEntry(entryId, userId);
    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.entry_deleted',
      'Удалена запись памяти вместе со связанной историей и кэшем.',
      userId,
      { entryId },
      requestId,
    );
  }

  async search(params: {
    userId: string;
    queryText: string;
    scopes?: MemoryScope[];
    categories?: MemoryCategory[];
    projectId?: string | null;
    includeExpired?: boolean;
    limit?: number;
  }): Promise<MemorySearchResponseDTO> {
    const settings = await this.repository.getSettings(params.userId);
    if (!settings.memoryEnabled) {
      return {
        memoryEnabled: false,
        vectorSearchUsed: false,
        searchMode: 'keyword_and_recency',
        honestNotice: 'Память пользователя отключена. Долгосрочная память не используется.',
        results: [],
      };
    }

    const cacheKey = JSON.stringify({
      q: params.queryText.trim().toLowerCase(),
      s: params.scopes ?? [],
      c: params.categories ?? [],
      p: params.projectId ?? null,
      e: Boolean(params.includeExpired),
      l: params.limit ?? 15,
    });

    const userCache = this.searchCache.get(params.userId);
    const cached = userCache?.get(cacheKey);
    if (cached) return cached;

    const entries = await this.repository.listEntries({
      userId: params.userId,
      includeExpired: params.includeExpired,
      limit: 200,
    });
    const response = searchMemoryEntries({
      userId: params.userId,
      memoryEnabled: settings.memoryEnabled,
      entries,
      queryText: params.queryText,
      scopes: params.scopes,
      categories: params.categories,
      projectId: params.projectId,
      includeExpired: params.includeExpired,
      limit: params.limit,
    });

    const nextCache = userCache ?? new Map<string, MemorySearchResponseDTO>();
    nextCache.set(cacheKey, response);
    this.searchCache.set(params.userId, nextCache);
    return response;
  }

  async buildSafeContextForPrompt(params: {
    userId: string;
    queryText: string;
    projectId?: string | null;
    limit?: number;
  }): Promise<string> {
    const searchRes = await this.search({
      userId: params.userId,
      queryText: params.queryText,
      projectId: params.projectId,
      limit: params.limit ?? 8,
    });
    if (!searchRes.memoryEnabled || searchRes.results.length === 0) return '';
    return formatUntrustedMemoryDataBlock(searchRes.results.map((r) => r.entry));
  }

  async getShortTermContext(params: {
    userId: string;
    conversationId: string;
    maxEntries?: number;
    maxChars?: number;
  }): Promise<ShortTermContextDTO> {
    const conversation = await this.workspaceRepository.getConversationById(
      params.conversationId,
      params.userId,
    );
    if (!conversation) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Разговор не найден или недоступен.');
    }
    const settings = await this.repository.getSettings(params.userId);
    const temporaryEntries =
      settings.memoryEnabled && settings.shortTermEnabled
        ? await this.repository.listEntries({
            userId: params.userId,
            scope: 'session',
            includeExpired: false,
            limit: 40,
          })
        : [];
    return buildShortTermContext({
      conversationId: conversation.id,
      messages: conversation.messages,
      temporaryEntries,
      maxEntries: params.maxEntries,
      maxChars: params.maxChars,
    });
  }

  async consolidate(userId: string, requestId?: string): Promise<MemoryConsolidationReportDTO> {
    const entries = await this.repository.listEntries({
      userId,
      includeExpired: true,
      limit: 200,
    });
    const analysis = analyzeMemoryConsolidation({ entries });
    const details: string[] = [];

    for (const expiredId of analysis.expiredEntryIds) {
      await this.repository.updateEntry(expiredId, userId, {
        status: 'expired',
        historyAction: 'expired',
        historyReason: 'Срок действия временной памяти истёк.',
        actorUserId: userId,
      });
      details.push(`Помечена устаревшей запись ${expiredId.slice(0, 8)}.`);
    }

    for (const dup of analysis.duplicates) {
      await this.repository.updateEntry(dup.duplicateEntryId, userId, {
        status: 'superseded',
        supersededById: dup.keepEntryId,
        historyAction: 'merged',
        historyReason: dup.reason,
        actorUserId: userId,
      });
      await this.repository.updateEntry(dup.keepEntryId, userId, {
        lastConfirmedAt: new Date().toISOString(),
        historyAction: 'confirmed',
        historyReason: 'Подтверждена при объединении дубликата.',
        actorUserId: userId,
      });
      details.push(`Объединён дубликат ${dup.duplicateEntryId.slice(0, 8)} → ${dup.keepEntryId.slice(0, 8)}.`);
    }

    for (const c of analysis.contradictions) {
      await this.repository.createContradiction({
        userId,
        projectId: c.projectId,
        entryAId: c.entryAId,
        entryBId: c.entryBId,
        topic: c.topic,
        reason: c.reason,
      });
      await this.repository.updateEntry(c.entryAId, userId, {
        status: 'contradicted',
        historyAction: 'contradicted',
        historyReason: c.reason,
        actorUserId: userId,
      });
      await this.repository.updateEntry(c.entryBId, userId, {
        status: 'contradicted',
        historyAction: 'contradicted',
        historyReason: c.reason,
        actorUserId: userId,
      });
      details.push(`Зафиксировано противоречие по теме «${c.topic}» (авто-перезапись отключена).`);
    }

    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.consolidated',
      'Выполнена консолидация памяти пользователя.',
      userId,
      {
        scannedCount: entries.length,
        duplicatesMerged: analysis.duplicates.length,
        contradictionsFound: analysis.contradictions.length,
        expiredMarked: analysis.expiredEntryIds.length,
      },
      requestId,
    );

    return {
      scannedCount: entries.length,
      duplicatesMerged: analysis.duplicates.length,
      contradictionsFound: analysis.contradictions.length,
      expiredMarked: analysis.expiredEntryIds.length,
      details,
    };
  }

  async resolveContradiction(params: {
    userId: string;
    contradictionId: string;
    resolution: 'keep_a' | 'keep_b' | 'keep_both' | 'dismiss';
    note: string;
    requestId?: string;
  }): Promise<MemoryContradictionDTO> {
    const existing = await this.repository.getContradictionById(params.contradictionId);
    if (!existing) throw new AppError(404, 'CONTRADICTION_NOT_FOUND', 'Противоречие не найдено.');
    if (existing.userId !== params.userId) {
      throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для разрешения этого противоречия.');
    }

    const statusMap = {
      keep_a: 'resolved_keep_a',
      keep_b: 'resolved_keep_b',
      keep_both: 'resolved_keep_both',
      dismiss: 'dismissed',
    } as const;

    const updated = await this.repository.resolveContradiction(
      params.contradictionId,
      params.userId,
      {
        status: statusMap[params.resolution],
        resolutionNote: params.note,
        resolvedByUserId: params.userId,
      },
    );
    if (!updated) throw new AppError(404, 'CONTRADICTION_NOT_FOUND', 'Противоречие не найдено.');

    if (params.resolution === 'keep_a') {
      await this.repository.updateEntry(existing.entryAId, params.userId, {
        status: 'active',
        lastConfirmedAt: new Date().toISOString(),
        historyAction: 'restored',
        historyReason: `Выбрана как актуальная: ${params.note}`,
        actorUserId: params.userId,
      });
      await this.repository.updateEntry(existing.entryBId, params.userId, {
        status: 'superseded',
        supersededById: existing.entryAId,
        historyAction: 'superseded',
        historyReason: `Заменена более актуальной записью: ${params.note}`,
        actorUserId: params.userId,
      });
    } else if (params.resolution === 'keep_b') {
      await this.repository.updateEntry(existing.entryBId, params.userId, {
        status: 'active',
        lastConfirmedAt: new Date().toISOString(),
        historyAction: 'restored',
        historyReason: `Выбрана как актуальная: ${params.note}`,
        actorUserId: params.userId,
      });
      await this.repository.updateEntry(existing.entryAId, params.userId, {
        status: 'superseded',
        supersededById: existing.entryBId,
        historyAction: 'superseded',
        historyReason: `Заменена более актуальной записью: ${params.note}`,
        actorUserId: params.userId,
      });
    } else {
      await this.repository.updateEntry(existing.entryAId, params.userId, {
        status: 'active',
        historyAction: 'restored',
        historyReason: `Оставлена после проверки: ${params.note}`,
        actorUserId: params.userId,
      });
      await this.repository.updateEntry(existing.entryBId, params.userId, {
        status: 'active',
        historyAction: 'restored',
        historyReason: `Оставлена после проверки: ${params.note}`,
        actorUserId: params.userId,
      });
    }

    this.invalidateUserCache(params.userId);
    await this.safeAuditLog(
      'memory.contradiction_resolved',
      'Разрешено противоречие в памяти пользователя.',
      params.userId,
      { contradictionId: params.contradictionId, resolution: params.resolution },
      params.requestId,
    );
    return updated;
  }

  async clearAllUserMemory(
    userId: string,
    requestId?: string,
  ): Promise<{ deletedEntries: number; deletedProjects: number }> {
    const res = await this.repository.clearUserMemory(userId);
    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.cleared_all',
      'Вся память пользователя и кэш полностью очищены.',
      userId,
      res,
      requestId,
    );
    return res;
  }

  async deleteProject(
    projectId: string,
    userId: string,
    requestId?: string,
  ): Promise<{ deleted: boolean; deletedEntries: number }> {
    const project = await this.repository.getProjectById(projectId);
    if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Проект памяти не найден.');
    if (project.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для удаления этого проекта.');
    }
    const res = await this.repository.deleteProject(projectId, userId);
    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.project_deleted',
      'Удалена память проекта и связанные записи.',
      userId,
      { projectId, deletedEntries: res.deletedEntries },
      requestId,
    );
    return res;
  }

  async deleteProjectMemories(projectId: string, userId: string, requestId?: string): Promise<number> {
    const project = await this.repository.getProjectById(projectId);
    if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Проект памяти не найден.');
    if (project.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для очистки памяти проекта.');
    }
    const count = await this.repository.deleteProjectMemories(projectId, userId);
    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.project_memories_cleared',
      'Очищены записи памяти конкретного проекта.',
      userId,
      { projectId, deletedEntries: count },
      requestId,
    );
    return count;
  }

  async createProject(
    userId: string,
    input: {
      name: string;
      goals?: string;
      techStack?: string[];
      architectureDecisions?: string[];
      currentStage?: string;
      completedTasks?: string[];
      remainingTasks?: string[];
      constraints?: string[];
    },
    requestId?: string,
  ): Promise<MemoryProjectDTO> {
    const settings = await this.repository.getSettings(userId);
    if (!settings.memoryEnabled || !settings.projectMemoryEnabled) {
      throw new AppError(
        403,
        'PROJECT_MEMORY_DISABLED',
        'Проектная память отключена. Включите память и дайте согласие в разделе приватности.',
      );
    }
    const safetyText = [
      input.name,
      input.goals ?? '',
      ...(input.techStack ?? []),
      ...(input.architectureDecisions ?? []),
      ...(input.constraints ?? []),
    ].join('\n');
    const safety = inspectMemorySafety(safetyText);
    if (!safety.allowed) {
      throw new AppError(
        400,
        'SECRET_BLOCKED',
        safety.blockedReason ?? 'Секреты нельзя сохранять в проектную память.',
      );
    }

    const project = await this.repository.createProject({
      userId,
      name: input.name.trim(),
      goals: (input.goals ?? '').trim(),
      techStack: input.techStack ?? [],
      architectureDecisions: input.architectureDecisions ?? [],
      currentStage: (input.currentStage ?? '').trim(),
      completedTasks: input.completedTasks ?? [],
      remainingTasks: input.remainingTasks ?? [],
      constraints: input.constraints ?? [],
      changeHistory: [
        {
          at: new Date().toISOString(),
          actorUserId: userId,
          summary: 'Проект создан.',
        },
      ],
    });
    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.project_created',
      'Создан контейнер проектной памяти.',
      userId,
      { projectId: project.id },
      requestId,
    );
    return project;
  }

  async updateProject(
    projectId: string,
    userId: string,
    input: {
      name?: string;
      goals?: string;
      techStack?: string[];
      architectureDecisions?: string[];
      currentStage?: string;
      completedTasks?: string[];
      remainingTasks?: string[];
      constraints?: string[];
      summary?: string;
    },
    requestId?: string,
  ): Promise<MemoryProjectDTO> {
    const existing = await this.repository.getProjectById(projectId);
    if (!existing) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Проект памяти не найден.');
    if (existing.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для изменения этого проекта.');
    }

    const safetyText = [
      input.name ?? '',
      input.goals ?? '',
      ...(input.techStack ?? []),
      ...(input.architectureDecisions ?? []),
      ...(input.constraints ?? []),
    ].join('\n');
    if (safetyText.trim()) {
      const safety = inspectMemorySafety(safetyText);
      if (!safety.allowed) {
        throw new AppError(
          400,
          'SECRET_BLOCKED',
          safety.blockedReason ?? 'Секреты нельзя сохранять в проектную память.',
        );
      }
    }

    const updated = await this.repository.updateProject(projectId, userId, {
      ...input,
      changeEntry: {
        at: new Date().toISOString(),
        actorUserId: userId,
        summary: input.summary?.trim() || 'Контекст проекта обновлён.',
      },
    });
    if (!updated) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Проект памяти не найден.');
    this.invalidateUserCache(userId);
    await this.safeAuditLog(
      'memory.project_updated',
      'Обновлён контекст проектной памяти.',
      userId,
      { projectId },
      requestId,
    );
    return updated;
  }
}
