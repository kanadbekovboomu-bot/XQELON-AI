/**
 * Express security middleware for XQELON AI.
 * Provides request tracing, hardened HTTP headers, strict CORS, general & auth rate limiting,
 * and optional constant-time Bearer key verification.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { SecurityConfig } from './env.ts';
import {
  CSRF_COOKIE_NAME,
  readCookie,
  REFRESH_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from './cookies.ts';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const safeId =
    incoming && /^[a-zA-Z0-9_-]{4,64}$/.test(incoming) ? incoming : randomUUID();
  req.requestId = safeId;
  res.setHeader('X-Request-Id', safeId);
  next();
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.removeHeader('X-Powered-By');
  // Avoid X-Frame-Options DENY so preview iframe continues to render.
  next();
}

function isOriginAllowed(origin: string, req: Request, allowedSet: Set<string>): boolean {
  if (allowedSet.has(origin)) return true;
  const host = req.header('x-forwarded-host')?.split(',')[0]?.trim() || req.header('host');
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function createCorsMiddleware(config: SecurityConfig) {
  const allowedSet = new Set(config.allowedOrigins);

  return function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
    const origin = req.header('origin');
    if (origin && isOriginAllowed(origin, req, allowedSet)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Request-Id, X-Requested-With, X-CSRF-Token, X-Auth-Transport',
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Multi-layer CSRF protection for cookie-authenticated state-changing requests:
 * 1. Verifies Origin (and Referer fallback) matches Host/X-Forwarded-Host or ALLOWED_ORIGINS.
 * 2. Requires custom header `X-Requested-With: XQELON-AI`.
 * 3. Requires double-submit `X-CSRF-Token` matching readable `xqelon_csrf` cookie.
 * Requests authenticated strictly via `Authorization: Bearer` (without auth cookies) are exempt.
 */
export function createCsrfProtectionMiddleware(config: SecurityConfig) {
  const allowedSet = new Set(config.allowedOrigins);

  return function csrfProtectionMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const origin = req.header('origin');
    if (origin && !isOriginAllowed(origin, req, allowedSet)) {
      res.status(403).json({
        error: {
          code: 'CSRF_ORIGIN_INVALID',
          message: 'Запрос отклонён политикой безопасности (недопустимый Origin).',
          requestId: req.requestId,
        },
      });
      return;
    }

    const hasBearerHeader = (req.header('authorization') ?? '').startsWith('Bearer ');
    const hasSessionCookie = Boolean(readCookie(req, SESSION_COOKIE_NAME));
    const hasRefreshCookie = Boolean(readCookie(req, REFRESH_COOKIE_NAME));
    const usesCookieAuth = (hasSessionCookie || hasRefreshCookie) && !hasBearerHeader;

    if (!usesCookieAuth) {
      next();
      return;
    }

    if (!origin) {
      const referer = req.header('referer');
      if (referer) {
        try {
          const refererOrigin = new URL(referer).origin;
          if (!isOriginAllowed(refererOrigin, req, allowedSet)) {
            res.status(403).json({
              error: {
                code: 'CSRF_ORIGIN_INVALID',
                message: 'Запрос отклонён политикой безопасности (недопустимый Referer).',
                requestId: req.requestId,
              },
            });
            return;
          }
        } catch {
          res.status(403).json({
            error: {
              code: 'CSRF_ORIGIN_INVALID',
              message: 'Запрос отклонён политикой безопасности (некорректный Referer).',
              requestId: req.requestId,
            },
          });
          return;
        }
      }
    }

    const requestedWith = req.header('x-requested-with')?.trim().toLowerCase() ?? '';
    if (requestedWith !== 'xqelon-ai') {
      res.status(403).json({
        error: {
          code: 'CSRF_VALIDATION_FAILED',
          message: 'Отсутствует защитный заголовок X-Requested-With.',
          requestId: req.requestId,
        },
      });
      return;
    }

    const csrfCookie = readCookie(req, CSRF_COOKIE_NAME);
    const csrfHeader = req.header('x-csrf-token')?.trim() ?? '';
    if (!csrfCookie || !csrfHeader || !safeTokenEquals(csrfHeader, csrfCookie)) {
      res.status(403).json({
        error: {
          code: 'CSRF_VALIDATION_FAILED',
          message: 'Недействительный или отсутствующий CSRF-токен. Обновите страницу.',
          requestId: req.requestId,
        },
      });
      return;
    }

    next();
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function makeLimiter(windowMs: number, maxRequests: number, code: string, message: string) {
  const buckets = new Map<string, RateBucket>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = buckets.get(key);

    if (buckets.size > 2000) {
      for (const [bucketKey, value] of buckets.entries()) {
        if (value.resetAt <= now) buckets.delete(bucketKey);
      }
    }

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      res.status(429).json({
        error: {
          code,
          message,
          requestId: req.requestId,
        },
      });
      return;
    }

    next();
  };
}

export function createRateLimitMiddleware(config: SecurityConfig) {
  return makeLimiter(
    config.rateLimitWindowMs,
    config.rateLimitMaxRequests,
    'RATE_LIMITED',
    'Слишком много запросов. Повторите попытку позже.',
  );
}

export function createAuthRateLimitMiddleware(config: SecurityConfig) {
  return makeLimiter(
    config.rateLimitWindowMs,
    config.authRateLimitMaxAttempts,
    'AUTH_RATE_LIMITED',
    'Слишком много попыток входа или регистрации. Подождите немного и повторите.',
  );
}

export function safeTokenEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Optional route guard for future internal-service deployments.
 */
export function createOptionalApiKeyGuard(config: SecurityConfig) {
  return function apiKeyGuard(req: Request, res: Response, next: NextFunction): void {
    if (!config.internalApiKey) {
      next();
      return;
    }

    const authHeader = req.header('authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Требуется заголовок Authorization: Bearer.',
          requestId: req.requestId,
        },
      });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || !safeTokenEquals(token, config.internalApiKey)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Недействительный ключ доступа.',
          requestId: req.requestId,
        },
      });
      return;
    }

    next();
  };
}
