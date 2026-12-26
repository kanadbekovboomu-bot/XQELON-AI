import { Router } from 'express';
import type { Request, Response } from 'express';
import type { WorkspaceRepository } from '../../database/repositories/contracts.ts';
import type { SecurityConfig } from '../../security/env.ts';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  verifyPassword,
} from '../../security/crypto.ts';
import {
  LoginAttemptTracker,
  createSessionAuthMiddleware,
  extractRefreshToken,
  extractSessionToken,
} from '../../security/auth.ts';
import {
  clearAuthCookies,
  CSRF_COOKIE_NAME,
  readCookie,
  setAuthCookies,
  setCsrfCookie,
} from '../../security/cookies.ts';
import { createAuthRateLimitMiddleware, safeTokenEquals } from '../../security/middleware.ts';
import {
  validateBootstrapOwnerInput,
  validateForgotPasswordInput,
  validateLoginInput,
  validateRegisterInput,
  validateResetPasswordInput,
} from '../../shared/validation.ts';
import type { AuthSessionDTO, BootstrapStatusDTO } from '../../shared/types.ts';
import type { SystemLogger } from '../logger.ts';
import { AppError } from '../errors.ts';

export function createAuthRouter(
  repository: WorkspaceRepository,
  securityConfig: SecurityConfig,
  logger: SystemLogger,
): Router {
  const router = Router();
  const authRateLimit = createAuthRateLimitMiddleware(securityConfig);
  const requireSession = createSessionAuthMiddleware(repository);
  const loginTracker = new LoginAttemptTracker(5, securityConfig.authLockoutMs);

  function wantsBearerTransport(req: Request): boolean {
    return req.header('x-auth-transport')?.trim().toLowerCase() === 'bearer';
  }

  async function issueSessionAndCookies(
    req: Request,
    res: Response,
    userId: string,
  ): Promise<AuthSessionDTO> {
    const sessionToken = generateOpaqueToken(32);
    const refreshToken = generateOpaqueToken(48);
    const csrfToken = generateOpaqueToken(24);
    const tokenHash = hashOpaqueToken(sessionToken);
    const refreshTokenHash = hashOpaqueToken(refreshToken);

    const now = Date.now();
    const expiresAt = new Date(now + securityConfig.accessSessionTtlMs).toISOString();
    const refreshExpiresAt = new Date(now + securityConfig.refreshSessionTtlMs).toISOString();

    await repository.createSession({
      userId,
      tokenHash,
      expiresAt,
      refreshTokenHash,
      refreshExpiresAt,
      ipAddress: req.ip ?? null,
      userAgent: req.header('user-agent')?.slice(0, 240) ?? null,
    });
    await repository.updateLastLogin(userId);
    const user = await repository.findUserById(userId);
    if (!user) throw new AppError(500, 'USER_READ_FAILED', 'Не удалось загрузить профиль.');

    setAuthCookies(res, req, securityConfig, {
      sessionToken,
      sessionMaxAgeMs: securityConfig.accessSessionTtlMs,
      refreshToken,
      refreshMaxAgeMs: securityConfig.refreshSessionTtlMs,
      csrfToken,
    });

    if (wantsBearerTransport(req)) {
      return { token: sessionToken, refreshToken, expiresAt, refreshExpiresAt, user };
    }
    return { expiresAt, refreshExpiresAt, user };
  }

  router.get('/bootstrap-status', async (_req, res, next) => {
    try {
      const ownerExists = await repository.hasOwner();
      const setupKeyMissingInProduction =
        securityConfig.nodeEnv === 'production' && !securityConfig.ownerSetupKey;
      const payload: BootstrapStatusDTO = {
        ownerExists,
        requiresSetupKey: Boolean(securityConfig.ownerSetupKey) || securityConfig.nodeEnv === 'production',
        setupKeyMissingInProduction,
      };
      res.json({ data: payload });
    } catch (error) {
      next(error);
    }
  });

  // Protected one-time OWNER setup endpoint.
  // Permanently locks once an OWNER exists in the database.
  router.post('/bootstrap-owner', authRateLimit, async (req, res, next) => {
    try {
      const ownerExists = await repository.hasOwner();
      if (ownerExists) {
        await logger.log({
          level: 'security',
          category: 'auth.bootstrap_owner',
          message: 'Отклонён повторный запрос создания OWNER (владелец уже назначен).',
          requestId: req.requestId,
        });
        throw new AppError(
          409,
          'OWNER_ALREADY_EXISTS',
          'Аккаунт OWNER уже создан. Повторная настройка заблокирована.',
        );
      }

      if (securityConfig.nodeEnv === 'production' && !securityConfig.ownerSetupKey) {
        await logger.log({
          level: 'security',
          category: 'auth.bootstrap_owner',
          message: 'Заблокирована попытка настройки OWNER в production без XQELON_OWNER_SETUP_KEY.',
          requestId: req.requestId,
        });
        throw new AppError(
          403,
          'OWNER_SETUP_KEY_REQUIRED',
          'В production-режиме настройка OWNER требует заданной переменной окружения XQELON_OWNER_SETUP_KEY.',
        );
      }

      const parsed = validateBootstrapOwnerInput(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных.', parsed.fieldErrors);
      }

      if (securityConfig.ownerSetupKey) {
        const providedKey = parsed.value.setupKey ?? '';
        if (!providedKey || !safeTokenEquals(providedKey, securityConfig.ownerSetupKey)) {
          await logger.log({
            level: 'security',
            category: 'auth.bootstrap_owner',
            message: 'Неверный ключ XQELON_OWNER_SETUP_KEY при попытке создать OWNER.',
            requestId: req.requestId,
          });
          throw new AppError(403, 'INVALID_SETUP_KEY', 'Неверный ключ первоначальной настройки.');
        }
      }

      const passwordHash = await hashPassword(parsed.value.password);
      const user = await repository.createUser({
        email: parsed.value.email,
        passwordHash,
        displayName: parsed.value.displayName,
        role: 'OWNER',
      });

      const session = await issueSessionAndCookies(req, res, user.id);
      await logger.log({
        level: 'security',
        category: 'auth.bootstrap_owner',
        message: 'Выполнена первоначальная настройка аккаунта OWNER.',
        requestId: req.requestId,
        userId: user.id,
      });

      res.status(201).json({ data: session });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505') {
        next(new AppError(409, 'OWNER_ALREADY_EXISTS', 'Аккаунт OWNER или email уже существует.'));
        return;
      }
      next(error);
    }
  });

  // Public registration ALWAYS assigns role = 'USER'.
  router.post('/register', authRateLimit, async (req, res, next) => {
    try {
      const parsed = validateRegisterInput(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных.', parsed.fieldErrors);
      }

      const existing = await repository.findUserByEmail(parsed.value.email);
      if (existing) {
        throw new AppError(409, 'EMAIL_TAKEN', 'Аккаунт с таким email уже зарегистрирован.');
      }

      const passwordHash = await hashPassword(parsed.value.password);
      const user = await repository.createUser({
        email: parsed.value.email,
        passwordHash,
        displayName: parsed.value.displayName,
        role: 'USER',
      });

      const session = await issueSessionAndCookies(req, res, user.id);
      await logger.log({
        level: 'info',
        category: 'auth.register',
        message: 'Зарегистрирован новый пользователь с ролью USER.',
        requestId: req.requestId,
        userId: user.id,
      });

      res.status(201).json({ data: session });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505') {
        next(new AppError(409, 'EMAIL_TAKEN', 'Аккаунт с таким email уже зарегистрирован.'));
        return;
      }
      next(error);
    }
  });

  router.post('/login', authRateLimit, async (req, res, next) => {
    try {
      const parsed = validateLoginInput(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных.', parsed.fieldErrors);
      }

      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const blockStatus = loginTracker.checkBlocked(clientIp, parsed.value.email);
      if (blockStatus.blocked) {
        res.setHeader('Retry-After', String(blockStatus.retryAfterSeconds));
        await logger.log({
          level: 'security',
          category: 'auth.login_blocked',
          message: 'Блокировка входа после серии неудачных попыток.',
          requestId: req.requestId,
        });
        throw new AppError(
          429,
          'ACCOUNT_TEMPORARILY_LOCKED',
          `Слишком много неудачных попыток. Повторите через ${Math.ceil(blockStatus.retryAfterSeconds / 60)} мин.`,
        );
      }

      const storedUser = await repository.findUserByEmail(parsed.value.email);
      const validPassword =
        storedUser && storedUser.isActive
          ? await verifyPassword(parsed.value.password, storedUser.passwordHash)
          : false;

      if (!storedUser || !validPassword) {
        const failure = loginTracker.recordFailure(clientIp, parsed.value.email);
        await logger.log({
          level: 'security',
          category: 'auth.login_failed',
          message: failure.locked
            ? 'Неверный логин или пароль. Включена временная блокировка.'
            : 'Неудачная попытка входа в аккаунт.',
          requestId: req.requestId,
          userId: storedUser?.id ?? null,
        });
        if (failure.locked) {
          res.setHeader('Retry-After', String(failure.retryAfterSeconds));
          throw new AppError(
            429,
            'ACCOUNT_TEMPORARILY_LOCKED',
            `Слишком много неудачных попыток. Повторите через ${Math.ceil(failure.retryAfterSeconds / 60)} мин.`,
          );
        }
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль.');
      }

      loginTracker.reset(clientIp, parsed.value.email);
      const session = await issueSessionAndCookies(req, res, storedUser.id);
      await logger.log({
        level: 'info',
        category: 'auth.login',
        message: 'Выполнен вход в аккаунт.',
        requestId: req.requestId,
        userId: storedUser.id,
      });

      res.json({ data: session });
    } catch (error) {
      next(error);
    }
  });

  // Rotates both short-lived access session token and refresh token atomically.
  router.post('/refresh', authRateLimit, async (req, res, next) => {
    try {
      const bodyRefresh =
        wantsBearerTransport(req) && typeof req.body?.refreshToken === 'string'
          ? req.body.refreshToken.trim()
          : null;
      const currentRefreshToken = bodyRefresh || extractRefreshToken(req);

      if (!currentRefreshToken) {
        clearAuthCookies(res, req, securityConfig);
        throw new AppError(401, 'REFRESH_INVALID', 'Сессия не найдена. Войдите снова.');
      }

      const currentRefreshHash = hashOpaqueToken(currentRefreshToken);
      const newSessionToken = generateOpaqueToken(32);
      const newRefreshToken = generateOpaqueToken(48);
      const newCsrfToken = generateOpaqueToken(24);

      const now = Date.now();
      const newExpiresAt = new Date(now + securityConfig.accessSessionTtlMs).toISOString();
      const newRefreshExpiresAt = new Date(now + securityConfig.refreshSessionTtlMs).toISOString();

      const rotated = await repository.rotateSessionTokens({
        currentRefreshTokenHash: currentRefreshHash,
        newTokenHash: hashOpaqueToken(newSessionToken),
        newExpiresAt,
        newRefreshTokenHash: hashOpaqueToken(newRefreshToken),
        newRefreshExpiresAt,
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent')?.slice(0, 240) ?? null,
      });

      if (!rotated) {
        clearAuthCookies(res, req, securityConfig);
        await logger.log({
          level: 'security',
          category: 'auth.refresh_rejected',
          message: 'Отклонён недействительный, отозванный или повторно использованный refresh-токен.',
          requestId: req.requestId,
        });
        throw new AppError(401, 'REFRESH_INVALID', 'Сессия истекла или была завершена. Войдите снова.');
      }

      setAuthCookies(res, req, securityConfig, {
        sessionToken: newSessionToken,
        sessionMaxAgeMs: securityConfig.accessSessionTtlMs,
        refreshToken: newRefreshToken,
        refreshMaxAgeMs: securityConfig.refreshSessionTtlMs,
        csrfToken: newCsrfToken,
      });

      const responseData: AuthSessionDTO = wantsBearerTransport(req)
        ? {
            token: newSessionToken,
            refreshToken: newRefreshToken,
            expiresAt: newExpiresAt,
            refreshExpiresAt: newRefreshExpiresAt,
            user: rotated.user,
          }
        : {
            expiresAt: newExpiresAt,
            refreshExpiresAt: newRefreshExpiresAt,
            user: rotated.user,
          };

      res.json({ data: responseData });
    } catch (error) {
      next(error);
    }
  });

  // Logout revokes both access and refresh tokens even if the access cookie has already expired,
  // and always clears all auth cookies.
  router.post('/logout', async (req, res, next) => {
    try {
      const extractedSession = extractSessionToken(req);
      const refreshToken = extractRefreshToken(req);
      let userId: string | null = null;

      if (extractedSession) {
        const tokenHash = hashOpaqueToken(extractedSession.token);
        const existing = await repository.findActiveSessionByTokenHash(tokenHash);
        userId = existing?.user.id ?? null;
        await repository.revokeSessionByTokenHash(tokenHash);
      }

      if (refreshToken) {
        const refreshHash = hashOpaqueToken(refreshToken);
        await repository.revokeSessionByRefreshTokenHash(refreshHash);
      }

      clearAuthCookies(res, req, securityConfig);

      await logger.log({
        level: 'info',
        category: 'auth.logout',
        message: 'Сессия завершена пользователем.',
        requestId: req.requestId,
        userId,
      });
      res.json({ data: { loggedOut: true } });
    } catch (error) {
      next(error);
    }
  });

  router.get('/me', requireSession, (req, res) => {
    if (req.authMethod === 'cookie' && !readCookie(req, CSRF_COOKIE_NAME)) {
      setCsrfCookie(
        res,
        req,
        securityConfig,
        generateOpaqueToken(24),
        securityConfig.refreshSessionTtlMs,
      );
    }
    res.json({ data: req.authUser });
  });

  router.post('/forgot-password', authRateLimit, async (req, res, next) => {
    try {
      const parsed = validateForgotPasswordInput(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки email.', parsed.fieldErrors);
      }

      // Never reveal whether the account exists.
      const storedUser = await repository.findUserByEmail(parsed.value.email);
      if (storedUser && storedUser.isActive) {
        const rawToken = generateOpaqueToken(24);
        const tokenHash = hashOpaqueToken(rawToken);
        const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
        await repository.createPasswordResetToken({
          userId: storedUser.id,
          tokenHash,
          expiresAt,
        });
        await logger.log({
          level: 'security',
          category: 'auth.password_reset_requested',
          message: 'Создан одноразовый токен восстановления пароля (ожидает SMTP-доставки).',
          requestId: req.requestId,
          userId: storedUser.id,
        });
      }

      res.json({
        data: {
          accepted: true,
          emailDeliveryConfigured: securityConfig.smtpConfigured,
          message: securityConfig.smtpConfigured
            ? 'Если аккаунт существует, инструкции для восстановления будут отправлены на email.'
            : 'Запрос обработан. Отправка писем не подключена (SMTP не настроен в .env) — настройте SMTP_* для реальной доставки ссылок восстановления.',
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/reset-password', authRateLimit, async (req, res, next) => {
    try {
      const parsed = validateResetPasswordInput(req.body);
      if (!parsed.ok) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных.', parsed.fieldErrors);
      }

      const tokenHash = hashOpaqueToken(parsed.value.token);
      const consumed = await repository.consumePasswordResetToken(tokenHash);
      if (!consumed) {
        throw new AppError(
          400,
          'INVALID_RESET_TOKEN',
          'Токен восстановления недействителен, уже использован или истёк.',
        );
      }

      const newHash = await hashPassword(parsed.value.newPassword);
      await repository.updatePasswordHash(consumed.userId, newHash);
      await repository.revokeAllUserSessions(consumed.userId);

      await logger.log({
        level: 'security',
        category: 'auth.password_reset_completed',
        message: 'Пароль обновлён, все активные сессии пользователя отозваны.',
        requestId: req.requestId,
        userId: consumed.userId,
      });

      res.json({ data: { reset: true } });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
