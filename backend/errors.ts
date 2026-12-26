/**
 * Structured HTTP error class and Express error-handling middleware.
 * Ensures stack traces and internal implementation details never leak to clients.
 */

import type { Request, Response, NextFunction } from 'express';
import type { ApiErrorPayload } from '../shared/types.ts';
import { describePostgresError, redactSecretValues } from '../database/postgres/pool.ts';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, string>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  const payload: ApiErrorPayload = {
    error: {
      code: 'NOT_FOUND',
      message: `Маршрут не найден: ${req.method} ${req.path}`,
      requestId: req.requestId,
    },
  };
  res.status(404).json(payload);
}

const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  '08001',
  '08006',
  '57P03',
  '28P01',
  '28000',
  '3D000',
]);

export function globalErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    const payload: ApiErrorPayload = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        requestId: req.requestId,
      },
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  // Handle malformed JSON bodies thrown by express.json()
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.parse.failed'
  ) {
    const payload: ApiErrorPayload = {
      error: {
        code: 'INVALID_JSON',
        message: 'Некорректный формат JSON в теле запроса.',
        requestId: req.requestId,
      },
    };
    res.status(400).json(payload);
    return;
  }

  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  if (pgCode === '22P02') {
    res.status(400).json({
      error: {
        code: 'INVALID_ID',
        message: 'Некорректный формат идентификатора.',
        requestId: req.requestId,
      },
    } satisfies ApiErrorPayload);
    return;
  }

  if (pgCode === '42P01') {
    const described = describePostgresError(err);
    console.error('[XQELON Backend DB Error]', {
      requestId: req.requestId,
      code: described.code,
      message: described.message,
    });
    res.status(503).json({
      error: {
        code: 'DATABASE_SCHEMA_OUTDATED',
        message: described.message,
        requestId: req.requestId,
      },
    } satisfies ApiErrorPayload);
    return;
  }

  if (DB_UNAVAILABLE_CODES.has(pgCode)) {
    const described = describePostgresError(err);
    console.error('[XQELON Backend DB Error]', {
      requestId: req.requestId,
      code: described.code,
      message: described.message,
    });
    res.status(503).json({
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: described.message,
        requestId: req.requestId,
      },
    } satisfies ApiErrorPayload);
    return;
  }

  const rawError = err instanceof Error ? err.message : String(err);
  console.error('[XQELON Backend Error]', {
    requestId: req.requestId,
    path: req.path,
    method: req.method,
    error: redactSecretValues(rawError, [process.env.DATABASE_URL, process.env.PG_PASSWORD]),
  });

  const payload: ApiErrorPayload = {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Внутренняя ошибка сервера. Попробуйте позже.',
      requestId: req.requestId,
    },
  };
  res.status(500).json(payload);
}
