/**
 * Authentication middleware, RBAC guards, and brute-force login attempt protection.
 */

import type { Request, Response, NextFunction } from 'express';
import type { UserAccountDTO, UserRole } from '../shared/types.ts';
import type { WorkspaceRepository } from '../database/repositories/contracts.ts';
import { hashOpaqueToken } from './crypto.ts';
import { readCookie, REFRESH_COOKIE_NAME, SESSION_COOKIE_NAME } from './cookies.ts';

declare global {
  namespace Express {
    interface Request {
      authUser?: UserAccountDTO;
      sessionTokenHash?: string;
      authMethod?: 'bearer' | 'cookie';
    }
  }
}

interface FailureRecord {
  count: number;
  lockedUntil: number;
  lastAttemptAt: number;
}

export class LoginAttemptTracker {
  private attempts = new Map<string, FailureRecord>();

  constructor(
    private readonly maxFailures = 5,
    private readonly lockoutMs = 15 * 60_000,
  ) {}

  private buildKey(ip: string, email: string): string {
    return `${ip.toLowerCase()}::${email.toLowerCase()}`;
  }

  checkBlocked(ip: string, email: string): { blocked: boolean; retryAfterSeconds: number } {
    const key = this.buildKey(ip, email);
    const record = this.attempts.get(key);
    if (!record) return { blocked: false, retryAfterSeconds: 0 };
    const now = Date.now();
    if (record.lockedUntil > now) {
      return {
        blocked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((record.lockedUntil - now) / 1000)),
      };
    }
    if (now - record.lastAttemptAt > this.lockoutMs * 2) {
      this.attempts.delete(key);
    }
    return { blocked: false, retryAfterSeconds: 0 };
  }

  recordFailure(ip: string, email: string): { locked: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    if (this.attempts.size > 5000) {
      for (const [key, value] of this.attempts.entries()) {
        if (value.lockedUntil <= now && now - value.lastAttemptAt > this.lockoutMs) {
          this.attempts.delete(key);
        }
      }
    }

    const key = this.buildKey(ip, email);
    const existing = this.attempts.get(key);
    const count = existing && existing.lockedUntil <= now ? existing.count + 1 : 1;
    const lockedUntil = count >= this.maxFailures ? now + this.lockoutMs : 0;

    this.attempts.set(key, {
      count,
      lockedUntil,
      lastAttemptAt: now,
    });

    if (lockedUntil > now) {
      return { locked: true, retryAfterSeconds: Math.ceil(this.lockoutMs / 1000) };
    }
    return { locked: false, retryAfterSeconds: 0 };
  }

  reset(ip: string, email: string): void {
    this.attempts.delete(this.buildKey(ip, email));
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function extractSessionToken(req: Request): { token: string; method: 'bearer' | 'cookie' } | null {
  const bearer = extractBearerToken(req);
  if (bearer) {
    return { token: bearer, method: 'bearer' };
  }
  const cookieToken = readCookie(req, SESSION_COOKIE_NAME);
  if (cookieToken) {
    return { token: cookieToken, method: 'cookie' };
  }
  return null;
}

export function extractRefreshToken(req: Request): string | null {
  return readCookie(req, REFRESH_COOKIE_NAME);
}

export function createSessionAuthMiddleware(repository: WorkspaceRepository) {
  return async function requireSession(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const extracted = extractSessionToken(req);
    if (!extracted) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Требуется вход в аккаунт.',
          requestId: req.requestId,
        },
      });
      return;
    }

    try {
      const tokenHash = hashOpaqueToken(extracted.token);
      const found = await repository.findActiveSessionByTokenHash(tokenHash);
      if (!found) {
        res.status(401).json({
          error: {
            code: 'SESSION_INVALID',
            message: 'Сессия недействительна или истекла. Войдите снова.',
            requestId: req.requestId,
          },
        });
        return;
      }

      req.authUser = found.user;
      req.sessionTokenHash = tokenHash;
      req.authMethod = extracted.method;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  const allowed = new Set<UserRole>(allowedRoles);
  return function roleGuard(req: Request, res: Response, next: NextFunction): void {
    if (!req.authUser) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Требуется вход в аккаунт.',
          requestId: req.requestId,
        },
      });
      return;
    }
    if (!allowed.has(req.authUser.role)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_ROLE',
          message: 'Недостаточно прав для выполнения этого действия.',
          requestId: req.requestId,
        },
      });
      return;
    }
    next();
  };
}
