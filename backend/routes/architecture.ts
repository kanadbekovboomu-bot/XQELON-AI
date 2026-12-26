import { Router } from 'express';
import { buildArchitectureOverview, type AIModelRouter } from '../../ai-core/index.ts';

export function createArchitectureRouter(aiRouter: AIModelRouter): Router {
  const router = Router();

  router.get('/ai-core', (_req, res) => {
    const overview = buildArchitectureOverview(aiRouter, process.env);
    res.json({ data: overview });
  });

  return router;
}
