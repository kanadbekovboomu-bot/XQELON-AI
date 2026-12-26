/**
 * Protected Stage 5 REST API for XQELON Multi-AI System.
 *
 * Security invariants:
 * - Strictly requires authenticated session + CSRF on mutating requests.
 * - Strict ownership checks (ADMIN/OWNER may inspect ?scope=all).
 * - Always executes in mock_dry_run mode (forceMockMode = true). Blocks live: true with 403.
 * - Never exposes API keys or secrets.
 */

import { Router } from 'express';
import { LIMITS } from '../../shared/constants.ts';
import type { ModelCapability } from '../../shared/model-router-types.ts';
import type { MultiAIConflictStatus } from '../../shared/multi-ai-types.ts';
import { MODEL_CAPABILITY_CATALOG } from '../../ai-core/providers/capabilities.ts';
import { appendConflictResolutionHistory } from '../../ai-core/multi-ai/conflict-resolver.ts';
import type { MultiAICoordinator } from '../../ai-core/multi-ai/coordinator.ts';
import type { AICoreRepository } from '../../database/repositories/ai-core-contracts.ts';
import type { MultiAIRepository } from '../../database/repositories/multi-ai-contracts.ts';
import { isValidUuid, sanitizeSingleLine } from '../../shared/validation.ts';
import { AppError } from '../errors.ts';

const VALID_CAPABILITIES = new Set<string>(MODEL_CAPABILITY_CATALOG.map((c) => c.id));
const VALID_CONFLICT_STATUS = new Set<string>([
  'open',
  'needs_verification',
  'escalated_to_user',
  'resolved',
]);
const VALID_FAIL_MODES = new Set<string>(['unavailable', 'timeout', 'error', 'rate_limit']);

function canAccessRun(user: Express.Request['authUser'], ownerUserId: string): boolean {
  if (!user) return false;
  if (user.id === ownerUserId) return true;
  return user.role === 'ADMIN' || user.role === 'OWNER';
}

export function createMultiAIRouter(
  coordinator: MultiAICoordinator,
  multiAiRepository: MultiAIRepository,
  aiCoreRepository: AICoreRepository,
): Router {
  const router = Router();

  router.get('/runs', async (req, res, next) => {
    try {
      const user = req.authUser!;
      const scopeAll =
        req.query.scope === 'all' && (user.role === 'ADMIN' || user.role === 'OWNER');
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 30;
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 30;
      const runs = await multiAiRepository.listRuns({
        userId: scopeAll ? undefined : user.id,
        limit,
      });
      res.json({ data: runs });
    } catch (error) {
      next(error);
    }
  });

  router.post('/runs', async (req, res, next) => {
    try {
      const user = req.authUser!;
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ожидается JSON-объект запуска Multi-AI.');
      }

      // Strictly block live/paid external API calls in Stage 5
      if (body.live === true || body.forceMockMode === false) {
        throw new AppError(
          403,
          'LIVE_CALLS_DISABLED',
          'Реальные внешние API-вызовы отключены на этапе 5 (forceMockMode=true).',
        );
      }

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt || prompt.length > LIMITS.taskPromptMax) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Укажите prompt длиной от 1 до ${LIMITS.taskPromptMax} символов.`,
        );
      }

      const title =
        typeof body.title === 'string' && body.title.trim()
          ? sanitizeSingleLine(body.title, LIMITS.taskTitleMax)
          : undefined;

      let sourceAiTaskId: string | null = null;
      if (body.sourceAiTaskId !== undefined && body.sourceAiTaskId !== null && body.sourceAiTaskId !== '') {
        if (typeof body.sourceAiTaskId !== 'string' || !isValidUuid(body.sourceAiTaskId)) {
          throw new AppError(400, 'INVALID_ID', 'Некорректный формат sourceAiTaskId.');
        }
        const task = await aiCoreRepository.getTaskById(body.sourceAiTaskId);
        if (!task || !canAccessRun(user, task.userId)) {
          throw new AppError(404, 'TASK_NOT_FOUND', 'Исходная задача AI Core не найдена или недоступна.');
        }
        sourceAiTaskId = task.id;
      }

      const maxConcurrency =
        typeof body.maxConcurrency === 'number' && Number.isFinite(body.maxConcurrency)
          ? Math.max(1, Math.min(LIMITS.multiAiMaxConcurrency, Math.floor(body.maxConcurrency)))
          : 2;

      const timeoutMs =
        typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
          ? Math.max(500, Math.min(LIMITS.multiAiMaxTimeoutMs, Math.floor(body.timeoutMs)))
          : 10_000;

      const maxRetries =
        typeof body.maxRetries === 'number' && Number.isFinite(body.maxRetries)
          ? Math.max(0, Math.min(LIMITS.multiAiMaxRetries, Math.floor(body.maxRetries)))
          : 1;

      const requiredCapabilities = Array.isArray(body.requiredCapabilities)
        ? (body.requiredCapabilities.filter(
            (c: unknown): c is string => typeof c === 'string' && VALID_CAPABILITIES.has(c),
          ) as ModelCapability[])
        : undefined;

      const preferredModels = Array.isArray(body.preferredModels)
        ? body.preferredModels
            .filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
            .slice(0, LIMITS.multiAiMaxParticipants)
            .map((m: string) => sanitizeSingleLine(m, 80))
        : undefined;

      const includeDemoContradiction = body.includeDemoContradiction === true;
      const simulateFailureOnModelId =
        typeof body.simulateFailureOnModelId === 'string' && body.simulateFailureOnModelId.trim()
          ? sanitizeSingleLine(body.simulateFailureOnModelId, 80)
          : null;
      const simulateFailureMode =
        typeof body.simulateFailureMode === 'string' && VALID_FAIL_MODES.has(body.simulateFailureMode)
          ? (body.simulateFailureMode as 'unavailable' | 'timeout' | 'error' | 'rate_limit')
          : 'unavailable';

      const run = await coordinator.createAndExecuteRun({
        userId: user.id,
        title,
        prompt,
        sourceAiTaskId,
        maxConcurrency,
        timeoutMs,
        maxRetries,
        requiredCapabilities,
        preferredModels,
        includeDemoContradiction,
        simulateFailureOnModelId,
        simulateFailureMode,
        requestId: req.requestId,
      });

      res.status(201).json({ data: run });
    } catch (error) {
      next(error);
    }
  });

  router.get('/runs/:id', async (req, res, next) => {
    try {
      const runId = req.params.id;
      if (!isValidUuid(runId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора запуска.');
      }
      const run = await multiAiRepository.getRunById(runId);
      if (!run) {
        throw new AppError(404, 'RUN_NOT_FOUND', 'Коллективная задача Multi-AI не найдена.');
      }
      if (!canAccessRun(req.authUser, run.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для просмотра этой задачи Multi-AI.');
      }
      res.json({ data: run });
    } catch (error) {
      next(error);
    }
  });

  router.post('/runs/:id/cancel', async (req, res, next) => {
    try {
      const runId = req.params.id;
      if (!isValidUuid(runId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора запуска.');
      }
      const existing = await multiAiRepository.getRunById(runId);
      if (!existing) {
        throw new AppError(404, 'RUN_NOT_FOUND', 'Коллективная задача Multi-AI не найдена.');
      }
      if (!canAccessRun(req.authUser, existing.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для отмены этой задачи Multi-AI.');
      }
      const cancelled = await coordinator.cancelRun(runId, req.authUser!.id, req.requestId);
      res.json({ data: cancelled });
    } catch (error) {
      next(error);
    }
  });

  router.post('/runs/:id/conflicts/:conflictId/resolve', async (req, res, next) => {
    try {
      const { id: runId, conflictId } = req.params;
      if (!isValidUuid(runId) || !isValidUuid(conflictId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора.');
      }
      const run = await multiAiRepository.getRunById(runId);
      if (!run) {
        throw new AppError(404, 'RUN_NOT_FOUND', 'Коллективная задача Multi-AI не найдена.');
      }
      if (!canAccessRun(req.authUser, run.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для изменения конфликтов этой задачи.');
      }
      const conflict = run.conflicts.find((c) => c.id === conflictId);
      if (!conflict) {
        throw new AppError(404, 'CONFLICT_NOT_FOUND', 'Конфликт не найден.');
      }

      const rawStatus = typeof req.body?.status === 'string' ? req.body.status : 'resolved';
      if (!VALID_CONFLICT_STATUS.has(rawStatus)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Некорректный статус разрешения конфликта.');
      }
      const note = typeof req.body?.note === 'string' ? sanitizeSingleLine(req.body.note, 500) : '';
      if (!note) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Укажите комментарий решения конфликта.');
      }

      const nextPatch = appendConflictResolutionHistory(conflict, {
        actorUserId: req.authUser!.id,
        nextStatus: rawStatus as MultiAIConflictStatus,
        note,
      });

      await multiAiRepository.updateConflictResolution(conflictId, runId, nextPatch);
      await multiAiRepository.appendEvent({
        runId,
        eventType: 'multi_ai.conflict_updated',
        level: 'security',
        message: `Статус конфликта «${conflict.topic}» изменён на ${rawStatus}.`,
        metadata: { conflictId, actorUserId: req.authUser!.id },
      });

      const updated = await multiAiRepository.getRunById(runId);
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
