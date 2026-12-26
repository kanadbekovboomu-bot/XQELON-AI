import { Router } from 'express';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import { validateUpdateProfile } from '../../shared/validation.ts';
import { AppError } from '../errors.ts';
import type { SystemLogger } from '../logger.ts';

export function createProfileRouter(
  repository: WorkspaceRepository,
  logger: SystemLogger,
): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const user = await repository.findUserById(req.authUser!.id);
      if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Профиль не найден.');
      res.json({ data: user.profile });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/', async (req, res, next) => {
    try {
      const parsed = validateUpdateProfile(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки профиля.', parsed.fieldErrors);
      }
      const updated = await repository.updateProfile(req.authUser!.id, parsed.value);
      if (!updated) throw new AppError(404, 'USER_NOT_FOUND', 'Профиль не найден.');
      await logger.log({
        level: 'info',
        category: 'profile.updated',
        message: 'Пользователь обновил профиль.',
        requestId: req.requestId,
        userId: req.authUser!.id,
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
