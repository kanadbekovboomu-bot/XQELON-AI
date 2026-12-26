/**
 * XQELON AI — Full-stack Node.js + Express entry point.
 * Mounts versioned backend REST API under /api and serves Vite middlewares in dev
 * or the compiled dist/ bundle in production on port 3000.
 */

import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createBackendApiRouter } from './backend/app.ts';
import { globalErrorHandler, securityHeadersMiddleware } from './backend/runtime-helpers.ts';
import { closePostgresPool } from './database/postgres/pool.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseAppUrlInfo(appUrl: string | undefined): { isHttps: boolean; hostname: string | null } {
  if (!appUrl) return { isHttps: false, hostname: null };
  try {
    const parsed = new URL(appUrl);
    return {
      isHttps: parsed.protocol === 'https:',
      hostname: parsed.hostname || null,
    };
  } catch {
    return { isHttps: false, hostname: null };
  }
}

async function startServer(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);

  const { apiRouter, dbStatus, repository } = createBackendApiRouter({ env: process.env });
  app.use('/api', apiRouter);

  if (repository.mode === 'postgresql') {
    const readiness = await repository.checkHealth();
    if (!readiness.connected) {
      const msg = `[XQELON DB] Нет подключения к PostgreSQL (${readiness.errorCode ?? 'UNKNOWN'}): ${readiness.errorMessage ?? 'проверьте PG_*'}`;
      if (isProduction) {
        await closePostgresPool();
        throw new Error(msg);
      }
      console.warn(msg);
    } else if (readiness.schemaReady === false) {
      const msg = `[XQELON DB] PostgreSQL подключён, но миграции не применены (${readiness.pendingMigrations?.join(', ') || readiness.missingTables?.join(', ')}). Выполните: npm run db:migrate`;
      if (isProduction) {
        await closePostgresPool();
        throw new Error(msg);
      }
      console.warn(msg);
    } else {
      console.log(`[XQELON DB] PostgreSQL готов (${readiness.latencyMs ?? 0} мс, схема актуальна).`);
    }
  }

  const rawPort = process.env.PORT ?? '3000';
  const port = Number.parseInt(rawPort, 10);
  const resolvedPort = Number.isFinite(port) && port > 0 ? port : 3000;

  const distDir = path.resolve(__dirname, 'dist');
  const httpServer = http.createServer(app);
  let viteMode = 'production-static';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const appUrlInfo = parseAppUrlInfo(process.env.APP_URL);
    const allowedHosts = appUrlInfo.hostname
      ? ['localhost', '127.0.0.1', appUrlInfo.hostname]
      : ['localhost', '127.0.0.1'];

    // In Vite 8, `server.ws` controls the WebSocket transport separately from `server.hmr`.
    // Attaching `ws.server` to `httpServer` avoids falling back to detached port 24678.
    const wsConfig = {
      server: httpServer,
      protocol: appUrlInfo.isHttps ? 'wss' : 'ws',
      clientPort: appUrlInfo.isHttps ? 443 : resolvedPort,
    };

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts,
        ws: wsConfig,
        hmr: hmrDisabled ? false : { overlay: true },
        watch: hmrDisabled ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    viteMode = hmrDisabled
      ? `development-ws-${appUrlInfo.isHttps ? 'wss:443' : `ws:${resolvedPort}`}-hmr-off`
      : `development-hmr-${appUrlInfo.isHttps ? 'wss:443' : `ws:${resolvedPort}`}`;
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(globalErrorHandler);

  httpServer.listen(resolvedPort, '0.0.0.0', () => {
    console.log(
      `[XQELON AI] Server running on http://0.0.0.0:${resolvedPort} (mode: ${viteMode}, storage: ${dbStatus.mode})`,
    );
  });

  const shutdown = () => {
    httpServer.close(() => {
      void closePostgresPool().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('[XQELON AI] Fatal startup error:', err);
  process.exit(1);
});
