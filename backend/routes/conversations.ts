import { Router } from 'express';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import {
  isValidEntityId,
  validateCreateConversation,
  validateCreateMessage,
  validateRenameConversation,
} from '../../shared/validation.ts';
import { AppError } from '../errors.ts';

export function createConversationsRouter(repository: WorkspaceRepository): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const userId = req.authUser!.id;
      const search = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : undefined;
      const conversations = await repository.listConversations(userId, search);
      res.json({
        data: conversations,
        meta: { count: conversations.length, storageMode: repository.mode },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const userId = req.authUser!.id;
      const parsed = validateCreateConversation(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных.', parsed.fieldErrors);
      }
      const created = await repository.createConversation(userId, parsed.value.title);
      res.status(201).json({ data: created });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/', async (req, res, next) => {
    try {
      await repository.clearAllConversations(req.authUser!.id);
      res.json({ data: { cleared: true } });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!isValidEntityId(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный идентификатор разговора.');
      }
      const conversation = await repository.getConversationById(req.authUser!.id, id);
      if (!conversation) {
        throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Разговор не найден.');
      }
      res.json({ data: conversation });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!isValidEntityId(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный идентификатор разговора.');
      }
      const parsed = validateRenameConversation(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных.', parsed.fieldErrors);
      }
      const updated = await repository.renameConversation(req.authUser!.id, id, parsed.value.title);
      if (!updated) {
        throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Разговор не найден.');
      }
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!isValidEntityId(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный идентификатор разговора.');
      }
      const deleted = await repository.deleteConversation(req.authUser!.id, id);
      if (!deleted) {
        throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Разговор не найден.');
      }
      res.json({ data: { id, deleted: true } });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/messages', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!isValidEntityId(id)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный идентификатор разговора.');
      }
      const parsed = validateCreateMessage(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки сообщения.', parsed.fieldErrors);
      }
      const result = await repository.appendUserMessage(
        req.authUser!.id,
        id,
        parsed.value.content,
      );
      if (!result) {
        throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Разговор не найден.');
      }
      res.status(201).json({
        data: result,
        meta: {
          aiCoreConnected: false,
          note: 'Сообщение сохранено для вашего аккаунта. Основной поток чата пока не вызывает AI Core и внешние ИИ-модели; маршрутизатор этапа 4 работает в mock_dry_run режиме в задачах AI Core и разделе «Модели и Router».',
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
