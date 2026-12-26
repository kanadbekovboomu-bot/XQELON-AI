import { Router } from 'express';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import { requireRole } from '../../security/auth.ts';
import { validateRoleUpdate } from '../../shared/validation.ts';
import { AppError } from '../errors.ts';
import type { SystemLogger } from '../logger.ts';

export function createAdminRouter(
  repository: WorkspaceRepository,
  logger: SystemLogger,
): Router {
  const router = Router();

  // Accessible to ADMIN and OWNER
  router.get('/users', requireRole('ADMIN', 'OWNER'), async (_req, res, next) => {
    try {
      const users = await repository.listUsers();
      res.json({ data: users, meta: { count: users.length } });
    } catch (error) {
      next(error);
    }
  });

  // Strictly restricted to OWNER only; cannot assign or revoke OWNER role via API
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  router.patch('/users/:id/role', requireRole('OWNER'), async (req, res, next) => {
    try {
      const targetUserId = req.params.id;
      if (!UUID_PATTERN.test(targetUserId)) {
        throw new AppError(400, 'INVALID_ID', 'Некорректный идентификатор пользователя.');
      }
      const parsed = validateRoleUpdate(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Недопустимая роль.', parsed.fieldErrors);
      }

      const updated = await repository.updateUserRole(targetUserId, parsed.value.role);
      if (!updated) {
        throw new AppError(
          404,
          'USER_NOT_MUTABLE',
          'Пользователь не найден или изменение роли OWNER запрещено.',
        );
      }

      await logger.log({
        level: 'security',
        category: 'rbac.role_changed',
        message: `OWNER изменил роль пользователя на ${parsed.value.role}.`,
        requestId: req.requestId,
        userId: req.authUser!.id,
        metadata: { targetUserId, newRole: parsed.value.role },
      });

      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  });

  router.get('/logs', requireRole('ADMIN', 'OWNER'), async (req, res, next) => {
    try {
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
      const logs = await repository.listLogs(limit);
      res.json({ data: logs, meta: { count: logs.length } });
    } catch (error) {
      next(error);
    }
  });

  router.get('/providers', requireRole('ADMIN', 'OWNER'), async (_req, res, next) => {
    try {
      const providers = await repository.listApiProviders(process.env);
      res.json({ data: providers });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
