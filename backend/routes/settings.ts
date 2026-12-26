import { Router } from 'express';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import { validateUpdateSettings } from '../../shared/validation.ts';
import { AppError } from '../errors.ts';

export function createSettingsRouter(repository: WorkspaceRepository): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const settings = await repository.getSettings(req.authUser!.id);
      res.json({ data: settings });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/', async (req, res, next) => {
    try {
      const parsed = validateUpdateSettings(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки настроек.', parsed.fieldErrors);
      }
      const updated = await repository.updateSettings(req.authUser!.id, parsed.value);
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
