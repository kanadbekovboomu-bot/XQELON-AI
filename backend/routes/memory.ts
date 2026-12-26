/**
 * Protected Stage 6 REST API for XQELON AI Memory System.
 *
 * Security invariants:
 * - Strictly requires authenticated session + CSRF on all mutations.
 * - Strict ownership checks on every single entry, project, and contradiction.
 * - Never returns another user's memory (not even to ADMIN/OWNER without explicit admin scope — strictly isolated!).
 * - Never logs raw memory content.
 */

import { Router } from 'express';
import { LIMITS } from '../../shared/constants.ts';
import {
  ALL_MEMORY_CATEGORIES,
  type MemoryCategory,
  type MemoryScope,
  type MemoryStatus,
} from '../../shared/memory-types.ts';
import { isValidEntityId, isValidUuid, sanitizeMultilineText, sanitizeSingleLine } from '../../shared/validation.ts';
import type { MemoryRepository } from '../../database/repositories/memory-contracts.ts';
import type { MemorySystemService } from '../../ai-core/memory/service.ts';
import { AppError } from '../errors.ts';

const VALID_SCOPES = new Set<string>(['session', 'user', 'project', 'global']);
const VALID_CATEGORIES = new Set<string>(ALL_MEMORY_CATEGORIES);
const VALID_STATUSES = new Set<string>(['active', 'superseded', 'contradicted', 'expired', 'archived']);
const VALID_RESOLUTIONS = new Set<string>(['keep_a', 'keep_b', 'keep_both', 'dismiss']);

function normalizeStringArray(raw: unknown, maxItems = 30, itemMaxLen = 240): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => sanitizeSingleLine(item, itemMaxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function createMemoryRouter(
  service: MemorySystemService,
  repository: MemoryRepository,
): Router {
  const router = Router();

  // --- Settings & Privacy Consent ---
  router.get('/settings', async (req, res, next) => {
    try {
      const settings = await service.getSettings(req.authUser!.id);
      res.json({ data: settings });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/settings', async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект настроек памяти.');
      }

      const enabledCategories = Array.isArray(body.enabledCategories)
        ? (body.enabledCategories.filter(
            (c: unknown): c is string => typeof c === 'string' && VALID_CATEGORIES.has(c),
          ) as MemoryCategory[])
        : undefined;

      const defaultTtlHours =
        typeof body.defaultTtlHours === 'number' && Number.isFinite(body.defaultTtlHours)
          ? Math.max(1, Math.min(8760, Math.floor(body.defaultTtlHours)))
          : undefined;

      const updated = await service.updateSettings(
        req.authUser!.id,
        {
          memoryEnabled: typeof body.memoryEnabled === 'boolean' ? body.memoryEnabled : undefined,
          shortTermEnabled:
            typeof body.shortTermEnabled === 'boolean' ? body.shortTermEnabled : undefined,
          longTermEnabled:
            typeof body.longTermEnabled === 'boolean' ? body.longTermEnabled : undefined,
          projectMemoryEnabled:
            typeof body.projectMemoryEnabled === 'boolean' ? body.projectMemoryEnabled : undefined,
          allowSensitiveMemory:
            typeof body.allowSensitiveMemory === 'boolean' ? body.allowSensitiveMemory : undefined,
          grantConsent: typeof body.grantConsent === 'boolean' ? body.grantConsent : undefined,
          enabledCategories,
          defaultTtlHours,
        },
        req.requestId,
      );
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  // --- Memory Entries CRUD ---
  router.get('/entries', async (req, res, next) => {
    try {
      const scope =
        typeof req.query.scope === 'string' && VALID_SCOPES.has(req.query.scope)
          ? (req.query.scope as MemoryScope)
          : undefined;
      const category =
        typeof req.query.category === 'string' && VALID_CATEGORIES.has(req.query.category)
          ? (req.query.category as MemoryCategory)
          : undefined;
      const status =
        typeof req.query.status === 'string' && VALID_STATUSES.has(req.query.status)
          ? (req.query.status as MemoryStatus)
          : undefined;
      const projectId =
        typeof req.query.projectId === 'string' && isValidUuid(req.query.projectId)
          ? req.query.projectId
          : undefined;
      const includeExpired = req.query.includeExpired === 'true';
      const rawLimit =
        typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 100;
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(LIMITS.memoryMaxEntriesPerList, rawLimit))
        : 100;

      const entries = await repository.listEntries({
        userId: req.authUser!.id,
        scope,
        category,
        projectId,
        status,
        includeExpired,
        limit,
      });
      res.json({ data: entries });
    } catch (error) {
      next(error);
    }
  });

  router.get('/entries/:id', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора записи памяти.');
      }
      const entry = await repository.getEntryById(id);
      if (!entry) {
        throw new AppError(404, 'MEMORY_NOT_FOUND', 'Запись памяти не найдена.');
      }
      if (entry.userId !== req.authUser!.id) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для доступа к этой записи памяти.');
      }
      res.json({ data: entry });
    } catch (error) {
      next(error);
    }
  });

  router.post('/entries', async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект записи памяти.');
      }

      const scope =
        typeof body.scope === 'string' && VALID_SCOPES.has(body.scope)
          ? (body.scope as MemoryScope)
          : 'user';
      const category =
        typeof body.category === 'string' && VALID_CATEGORIES.has(body.category)
          ? (body.category as MemoryCategory)
          : 'fact';
      const memoryKey =
        typeof body.memoryKey === 'string'
          ? sanitizeSingleLine(body.memoryKey, LIMITS.memoryKeyMax)
          : '';
      const content =
        typeof body.content === 'string'
          ? sanitizeMultilineText(body.content, LIMITS.memoryContentMax)
          : '';

      if (!memoryKey) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите ключ/заголовок записи (memoryKey).');
      }
      if (!content) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите содержимое записи памяти.');
      }

      let projectId: string | null = null;
      if (body.projectId !== undefined && body.projectId !== null && body.projectId !== '') {
        if (typeof body.projectId !== 'string' || !isValidUuid(body.projectId)) {
          throw new AppError(400, 'INVALID_ID', 'Некорректный формат projectId.');
        }
        projectId = body.projectId;
      }

      let sourceConversationId: string | null = null;
      if (body.sourceConversationId && typeof body.sourceConversationId === 'string') {
        if (isValidEntityId(body.sourceConversationId)) {
          sourceConversationId = body.sourceConversationId;
        }
      }

      let sourceMessageId: string | null = null;
      if (body.sourceMessageId && typeof body.sourceMessageId === 'string') {
        if (isValidEntityId(body.sourceMessageId)) {
          sourceMessageId = body.sourceMessageId;
        }
      }

      const expiresAt =
        typeof body.expiresAt === 'string' && !Number.isNaN(Date.parse(body.expiresAt))
          ? new Date(body.expiresAt).toISOString()
          : null;

      const confidence =
        typeof body.confidence === 'number' && Number.isFinite(body.confidence)
          ? body.confidence
          : 0.8;

      const created = await service.createEntry({
        userId: req.authUser!.id,
        projectId,
        scope,
        category,
        memoryKey,
        content,
        sourceConversationId,
        sourceMessageId,
        confidence,
        expiresAt,
        explicitSensitiveConsent: body.explicitSensitiveConsent === true,
        requestId: req.requestId,
      });
      res.status(201).json({ data: created });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/entries/:id', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора записи памяти.');
      }
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект обновления.');
      }

      let expiresAt: string | null | undefined = undefined;
      if (body.expiresAt === null || body.expiresAt === '') {
        expiresAt = null;
      } else if (typeof body.expiresAt === 'string' && !Number.isNaN(Date.parse(body.expiresAt))) {
        expiresAt = new Date(body.expiresAt).toISOString();
      }

      const updated = await service.updateEntry(id, req.authUser!.id, {
        memoryKey:
          typeof body.memoryKey === 'string'
            ? sanitizeSingleLine(body.memoryKey, LIMITS.memoryKeyMax)
            : undefined,
        content:
          typeof body.content === 'string'
            ? sanitizeMultilineText(body.content, LIMITS.memoryContentMax)
            : undefined,
        scope:
          typeof body.scope === 'string' && VALID_SCOPES.has(body.scope)
            ? (body.scope as MemoryScope)
            : undefined,
        category:
          typeof body.category === 'string' && VALID_CATEGORIES.has(body.category)
            ? (body.category as MemoryCategory)
            : undefined,
        confidence:
          typeof body.confidence === 'number' && Number.isFinite(body.confidence)
            ? Math.max(0.1, Math.min(1, body.confidence))
            : undefined,
        expiresAt,
        confirm: body.confirm === true,
        explicitSensitiveConsent: body.explicitSensitiveConsent === true,
        reason: typeof body.reason === 'string' ? sanitizeSingleLine(body.reason, 240) : undefined,
        requestId: req.requestId,
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/entries/:id', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора записи памяти.');
      }
      await service.deleteEntry(id, req.authUser!.id, req.requestId);
      res.json({ data: { id, deleted: true } });
    } catch (error) {
      next(error);
    }
  });

  // --- Search (GET & POST) ---
  async function handleSearch(
    userId: string,
    payload: {
      queryText?: unknown;
      scopes?: unknown;
      categories?: unknown;
      projectId?: unknown;
      includeExpired?: unknown;
      limit?: unknown;
    },
  ) {
    const queryText =
      typeof payload.queryText === 'string'
        ? sanitizeSingleLine(payload.queryText, LIMITS.memorySearchQueryMax)
        : '';
    const scopes = Array.isArray(payload.scopes)
      ? (payload.scopes.filter((s): s is string => typeof s === 'string' && VALID_SCOPES.has(s)) as MemoryScope[])
      : typeof payload.scopes === 'string' && VALID_SCOPES.has(payload.scopes)
        ? [payload.scopes as MemoryScope]
        : undefined;
    const categories = Array.isArray(payload.categories)
      ? (payload.categories.filter(
          (c): c is string => typeof c === 'string' && VALID_CATEGORIES.has(c),
        ) as MemoryCategory[])
      : typeof payload.categories === 'string' && VALID_CATEGORIES.has(payload.categories)
        ? [payload.categories as MemoryCategory]
        : undefined;
    const projectId =
      typeof payload.projectId === 'string' && isValidUuid(payload.projectId)
        ? payload.projectId
        : null;
    const rawLimit =
      typeof payload.limit === 'number'
        ? payload.limit
        : typeof payload.limit === 'string'
          ? Number.parseInt(payload.limit, 10)
          : 15;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, rawLimit)) : 15;

    return service.search({
      userId,
      queryText,
      scopes,
      categories,
      projectId,
      includeExpired: payload.includeExpired === true || payload.includeExpired === 'true',
      limit,
    });
  }

  router.get('/search', async (req, res, next) => {
    try {
      const result = await handleSearch(req.authUser!.id, {
        queryText: req.query.q ?? '',
        scopes: req.query.scope,
        categories: req.query.category,
        projectId: req.query.projectId,
        includeExpired: req.query.includeExpired,
        limit: req.query.limit,
      });
      res.json({ data: result });
    } catch (error) {
      next(error);
    }
  });

  router.post('/search', async (req, res, next) => {
    try {
      const body = req.body ?? {};
      const result = await handleSearch(req.authUser!.id, {
        queryText: body.q ?? body.queryText ?? '',
        scopes: body.scopes,
        categories: body.categories,
        projectId: body.projectId,
        includeExpired: body.includeExpired,
        limit: body.limit,
      });
      res.json({ data: result });
    } catch (error) {
      next(error);
    }
  });

  // --- Short-Term Memory Context ---
  router.get('/short-term/:conversationId', async (req, res, next) => {
    try {
      const convId = req.params.conversationId;
      if (!isValidEntityId(convId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора разговора.');
      }
      const ctx = await service.getShortTermContext({
        userId: req.authUser!.id,
        conversationId: convId,
        maxEntries:
          typeof req.query.maxEntries === 'string'
            ? Number.parseInt(req.query.maxEntries, 10)
            : undefined,
        maxChars:
          typeof req.query.maxChars === 'string'
            ? Number.parseInt(req.query.maxChars, 10)
            : undefined,
      });
      res.json({ data: ctx });
    } catch (error) {
      next(error);
    }
  });

  // --- Project Memory ---
  router.get('/projects', async (req, res, next) => {
    try {
      const projects = await repository.listProjects(req.authUser!.id);
      res.json({ data: projects });
    } catch (error) {
      next(error);
    }
  });

  router.post('/projects', async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект проекта.');
      }
      const name =
        typeof body.name === 'string'
          ? sanitizeSingleLine(body.name, LIMITS.memoryProjectNameMax)
          : '';
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите название проекта.');
      }

      const project = await service.createProject(
        req.authUser!.id,
        {
          name,
          goals:
            typeof body.goals === 'string'
              ? sanitizeMultilineText(body.goals, LIMITS.memoryProjectTextMax)
              : '',
          techStack: normalizeStringArray(body.techStack) ?? [],
          architectureDecisions: normalizeStringArray(body.architectureDecisions) ?? [],
          currentStage:
            typeof body.currentStage === 'string'
              ? sanitizeSingleLine(body.currentStage, 120)
              : '',
          completedTasks: normalizeStringArray(body.completedTasks) ?? [],
          remainingTasks: normalizeStringArray(body.remainingTasks) ?? [],
          constraints: normalizeStringArray(body.constraints) ?? [],
        },
        req.requestId,
      );
      res.status(201).json({ data: project });
    } catch (error) {
      next(error);
    }
  });

  router.get('/projects/:id', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат projectId.');
      }
      const project = await repository.getProjectById(id);
      if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Проект памяти не найден.');
      if (project.userId !== req.authUser!.id) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для просмотра этого проекта.');
      }
      const entries = await repository.listEntries({
        userId: req.authUser!.id,
        projectId: id,
        includeExpired: false,
        limit: 100,
      });
      res.json({ data: { project, entries } });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/projects/:id', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат projectId.');
      }
      const body = req.body ?? {};
      const updated = await service.updateProject(
        id,
        req.authUser!.id,
        {
          name:
            typeof body.name === 'string'
              ? sanitizeSingleLine(body.name, LIMITS.memoryProjectNameMax)
              : undefined,
          goals:
            typeof body.goals === 'string'
              ? sanitizeMultilineText(body.goals, LIMITS.memoryProjectTextMax)
              : undefined,
          techStack: normalizeStringArray(body.techStack),
          architectureDecisions: normalizeStringArray(body.architectureDecisions),
          currentStage:
            typeof body.currentStage === 'string'
              ? sanitizeSingleLine(body.currentStage, 120)
              : undefined,
          completedTasks: normalizeStringArray(body.completedTasks),
          remainingTasks: normalizeStringArray(body.remainingTasks),
          constraints: normalizeStringArray(body.constraints),
          summary:
            typeof body.summary === 'string' ? sanitizeSingleLine(body.summary, 240) : undefined,
        },
        req.requestId,
      );
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/projects/:id/memories', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат projectId.');
      }
      const deletedEntries = await service.deleteProjectMemories(id, req.authUser!.id, req.requestId);
      res.json({ data: { projectId: id, deletedEntries } });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/projects/:id', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат projectId.');
      }
      const result = await service.deleteProject(id, req.authUser!.id, req.requestId);
      res.json({ data: { projectId: id, ...result } });
    } catch (error) {
      next(error);
    }
  });

  // --- Contradictions & Consolidation ---
  router.get('/contradictions', async (req, res, next) => {
    try {
      const items = await repository.listContradictions(req.authUser!.id);
      res.json({ data: items });
    } catch (error) {
      next(error);
    }
  });

  router.post('/contradictions/:id/resolve', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!isValidUuid(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора противоречия.');
      }
      const resolution = typeof req.body?.resolution === 'string' ? req.body.resolution : '';
      if (!VALID_RESOLUTIONS.has(resolution)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Укажите resolution: keep_a, keep_b, keep_both или dismiss.',
        );
      }
      const note =
        typeof req.body?.note === 'string' ? sanitizeSingleLine(req.body.note, 400) : '';
      if (!note) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите комментарий решения противоречия.');
      }
      const updated = await service.resolveContradiction({
        userId: req.authUser!.id,
        contradictionId: id,
        resolution: resolution as 'keep_a' | 'keep_b' | 'keep_both' | 'dismiss',
        note,
        requestId: req.requestId,
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  router.post('/consolidate', async (req, res, next) => {
    try {
      const report = await service.consolidate(req.authUser!.id, req.requestId);
      res.json({ data: report });
    } catch (error) {
      next(error);
    }
  });

  // --- Wipe All User Memory ---
  router.delete('/clear', async (req, res, next) => {
    try {
      if (req.body?.confirm !== true && req.query.confirm !== 'true') {
        throw new AppError(
          400,
          'CONFIRMATION_REQUIRED',
          'Для полной очистки памяти передайте confirm=true.',
        );
      }
      const result = await service.clearAllUserMemory(req.authUser!.id, req.requestId);
      res.json({ data: result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
