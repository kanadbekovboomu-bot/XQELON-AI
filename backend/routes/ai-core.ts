/**
 * Protected Stage 3 REST API routes for XQELON Own AI Core.
 * Strictly requires authenticated session + CSRF (on mutating methods) + RBAC/ownership checks.
 */

import { Router } from 'express';
import {
  buildTaskStatusSnapshot,
  type AIOrchestrator,
} from '../../ai-core/orchestration/orchestrator.ts';
import type { AICoreRepository } from '../../database/repositories/ai-core-contracts.ts';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import {
  isValidUuid,
  validateApprovalDecision,
  validateCreateAICoreTask,
} from '../../shared/validation.ts';
import { LIMITS } from '../../shared/constants.ts';
import { AppError } from '../errors.ts';

function canAccessTask(
  user: Express.Request['authUser'],
  taskUserId: string,
): boolean {
  if (!user) return false;
  if (user.id === taskUserId) return true;
  return user.role === 'ADMIN' || user.role === 'OWNER';
}

export function createAICoreRouter(
  orchestrator: AIOrchestrator,
  aiCoreRepository: AICoreRepository,
  workspaceRepository: WorkspaceRepository,
): Router {
  const router = Router();

  // List tasks (scoped to req.authUser; ADMIN/OWNER may pass ?scope=all)
  router.get('/tasks', async (req, res, next) => {
    try {
      const user = req.authUser!;
      const scopeAll =
        req.query.scope === 'all' && (user.role === 'ADMIN' || user.role === 'OWNER');
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(LIMITS.maxTasksPerList, rawLimit))
        : 50;

      const tasks = await aiCoreRepository.listTasks({
        userId: scopeAll ? undefined : user.id,
        limit,
      });

      res.json({ data: tasks });
    } catch (error) {
      next(error);
    }
  });

  // Create (and optionally execute immediately) a new AI Core task
  router.post('/tasks', async (req, res, next) => {
    try {
      const user = req.authUser!;
      const parsed = validateCreateAICoreTask(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки параметров задачи.', parsed.fieldErrors);
      }

      let contextMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = [];
      let conversationId: string | null = null;

      if (parsed.value.conversationId) {
        const conversation = await workspaceRepository.getConversationById(
          user.id,
          parsed.value.conversationId,
        );
        if (!conversation) {
          throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Указанный разговор не найден или недоступен.');
        }
        conversationId = conversation.id;
        contextMessages = conversation.messages.slice(-12).map((m) => ({
          role: m.role,
          content: m.content,
        }));
      }

      const task = await orchestrator.createTask({
        userId: user.id,
        conversationId,
        prompt: parsed.value.prompt,
        title: parsed.value.title,
        contextMessages,
        executeImmediately: parsed.value.executeImmediately,
        requestId: req.requestId,
      });

      res.status(201).json({ data: task });
    } catch (error) {
      next(error);
    }
  });

  // Get full task detail
  router.get('/tasks/:id', async (req, res, next) => {
    try {
      const taskId = req.params.id;
      if (!isValidUuid(taskId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора задачи.');
      }
      const task = await aiCoreRepository.getTaskById(taskId);
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Задача не найдена.');
      }
      if (!canAccessTask(req.authUser, task.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для просмотра этой задачи.');
      }
      res.json({ data: task });
    } catch (error) {
      next(error);
    }
  });

  // Get task plan & subtasks
  router.get('/tasks/:id/plan', async (req, res, next) => {
    try {
      const taskId = req.params.id;
      if (!isValidUuid(taskId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора задачи.');
      }
      const task = await aiCoreRepository.getTaskById(taskId);
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Задача не найдена.');
      }
      if (!canAccessTask(req.authUser, task.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для просмотра плана задачи.');
      }
      res.json({ data: task.plan });
    } catch (error) {
      next(error);
    }
  });

  // Get lightweight status snapshot
  router.get('/tasks/:id/status', async (req, res, next) => {
    try {
      const taskId = req.params.id;
      if (!isValidUuid(taskId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора задачи.');
      }
      const task = await aiCoreRepository.getTaskById(taskId);
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Задача не найдена.');
      }
      if (!canAccessTask(req.authUser, task.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для просмотра статуса задачи.');
      }
      res.json({ data: buildTaskStatusSnapshot(task) });
    } catch (error) {
      next(error);
    }
  });

  // Get task result & verification report
  router.get('/tasks/:id/result', async (req, res, next) => {
    try {
      const taskId = req.params.id;
      if (!isValidUuid(taskId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора задачи.');
      }
      const task = await aiCoreRepository.getTaskById(taskId);
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Задача не найдена.');
      }
      if (!canAccessTask(req.authUser, task.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для просмотра результата задачи.');
      }
      res.json({
        data: {
          taskId: task.id,
          status: task.status,
          result: task.result,
          errorMessage: task.errorMessage,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // Cancel task
  router.post('/tasks/:id/cancel', async (req, res, next) => {
    try {
      const taskId = req.params.id;
      if (!isValidUuid(taskId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора задачи.');
      }
      const existing = await aiCoreRepository.getTaskById(taskId);
      if (!existing) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Задача не найдена.');
      }
      if (!canAccessTask(req.authUser, existing.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для отмены этой задачи.');
      }
      const cancelled = await orchestrator.cancelTask(taskId, req.authUser!.id, req.requestId);
      res.json({ data: cancelled });
    } catch (error) {
      next(error);
    }
  });

  // Human approval decision
  router.post('/tasks/:id/approvals/:approvalId/decision', async (req, res, next) => {
    try {
      const { id: taskId, approvalId } = req.params;
      if (!isValidUuid(taskId) || !isValidUuid(approvalId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный формат идентификатора.');
      }
      const parsed = validateApprovalDecision(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки решения подтверждения.', parsed.fieldErrors);
      }

      const existing = await aiCoreRepository.getTaskById(taskId);
      if (!existing) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Задача не найдена.');
      }
      if (!canAccessTask(req.authUser, existing.userId)) {
        throw new AppError(403, 'FORBIDDEN', 'Недостаточно прав для подтверждения этой задачи.');
      }

      const outcome = await orchestrator.decideApproval({
        taskId,
        approvalId,
        decidedByUserId: req.authUser!.id,
        decision: parsed.value.decision,
        note: parsed.value.note,
        requestId: req.requestId,
      });

      if (!outcome) {
        throw new AppError(409, 'APPROVAL_NOT_PENDING', 'Запрос подтверждения не найден или уже обработан.');
      }

      res.json({ data: outcome.task, meta: { approvalStatus: outcome.approvalStatus } });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
