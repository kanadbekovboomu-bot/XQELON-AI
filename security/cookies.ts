/**
 * Secure cookie helpers for XQELON AI session management.
 * Emits HttpOnly session & refresh cookies plus a readable double-submit CSRF cookie.
 * Automatically uses `Secure; SameSite=None; Partitioned` on HTTPS/production (including iframes)
 * and `SameSite=Lax` strictly for plain HTTP local development/testing.
 */

import type { Request, Response } from 'express';
import type { SecurityConfig } from './env.ts';

export const SESSION_COOKIE_NAME = 'xqelon_sid';
export const REFRESH_COOKIE_NAME = 'xqelon_rid';
export const CSRF_COOKIE_NAME = 'xqelon_csrf';

export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite: 'Lax' | 'Strict' | 'None';
  partitioned?: boolean;
  path: string;
  maxAgeMs?: number;
  expires?: Date;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const rawName = pair.slice(0, eqIndex).trim();
    const rawValue = pair.slice(eqIndex + 1).trim();
    if (!rawName || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(rawName)) continue;
    try {
      result[rawName] = decodeURIComponent(rawValue);
    } catch {
      result[rawName] = rawValue;
    }
  }
  return result;
}

export function readCookie(req: Request, name: string): string | null {
  const cookies = parseCookies(req.header('cookie'));
  const value = cookies[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function isSecureCookieContext(req: Request, config: SecurityConfig): boolean {
  if (config.nodeEnv === 'production') return true;
  if (req.secure) return true;
  const forwardedProto = req.header('x-forwarded-proto');
  if (forwardedProto) {
    const firstProto = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (firstProto === 'https') return true;
  }
  const origin = req.header('origin');
  if (origin && origin.startsWith('https://')) return true;
  return false;
}

export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts: string[] = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path}`];

  if (typeof options.maxAgeMs === 'number') {
    const maxAgeSec = Math.max(0, Math.floor(options.maxAgeMs / 1000));
    parts.push(`Max-Age=${maxAgeSec}`);
  }
  if (options.expires) {
    parts.push(`Expires=${options.expires.toUTCString()}`);
  }
  if (options.httpOnly) {
    parts.push('HttpOnly');
  }
  parts.push(`SameSite=${options.sameSite}`);
  if (options.secure) {
    parts.push('Secure');
  }
  if (options.partitioned && options.secure) {
    parts.push('Partitioned');
  }

  return parts.join('; ');
}

function appendSetCookie(res: Response, cookieValue: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieValue]);
    return;
  }
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
    return;
  }
  res.setHeader('Set-Cookie', [String(existing), cookieValue]);
}

export function setAuthCookies(
  res: Response,
  req: Request,
  config: SecurityConfig,
  params: {
    sessionToken: string;
    sessionMaxAgeMs: number;
    refreshToken: string;
    refreshMaxAgeMs: number;
    csrfToken: string;
  },
): void {
  const secure = isSecureCookieContext(req, config);
  const sameSite: CookieOptions['sameSite'] = secure ? 'None' : 'Lax';
  const partitioned = secure;

  appendSetCookie(
    res,
    serializeCookie(SESSION_COOKIE_NAME, params.sessionToken, {
      httpOnly: true,
      secure,
      sameSite,
      partitioned,
      path: '/',
      maxAgeMs: params.sessionMaxAgeMs,
    }),
  );

  appendSetCookie(
    res,
    serializeCookie(REFRESH_COOKIE_NAME, params.refreshToken, {
      httpOnly: true,
      secure,
      sameSite,
      partitioned,
      path: REFRESH_COOKIE_PATH,
      maxAgeMs: params.refreshMaxAgeMs,
    }),
  );

  appendSetCookie(
    res,
    serializeCookie(CSRF_COOKIE_NAME, params.csrfToken, {
      httpOnly: false,
      secure,
      sameSite,
      partitioned,
      path: '/',
      maxAgeMs: params.refreshMaxAgeMs,
    }),
  );
}

export function setCsrfCookie(
  res: Response,
  req: Request,
  config: SecurityConfig,
  csrfToken: string,
  maxAgeMs: number,
): void {
  const secure = isSecureCookieContext(req, config);
  const sameSite: CookieOptions['sameSite'] = secure ? 'None' : 'Lax';
  appendSetCookie(
    res,
    serializeCookie(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false,
      secure,
      sameSite,
      partitioned: secure,
      path: '/',
      maxAgeMs,
    }),
  );
}

export function clearAuthCookies(res: Response, req: Request, config: SecurityConfig): void {
  const secure = isSecureCookieContext(req, config);
  const sameSite: CookieOptions['sameSite'] = secure ? 'None' : 'Lax';
  const partitioned = secure;
  const expiredDate = new Date(0);

  appendSetCookie(
    res,
    serializeCookie(SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      secure,
      sameSite,
      partitioned,
      path: '/',
      maxAgeMs: 0,
      expires: expiredDate,
    }),
  );

  appendSetCookie(
    res,
    serializeCookie(REFRESH_COOKIE_NAME, '', {
      httpOnly: true,
      secure,
      sameSite,
      partitioned,
      path: REFRESH_COOKIE_PATH,
      maxAgeMs: 0,
      expires: expiredDate,
    }),
  );

  appendSetCookie(
    res,
    serializeCookie(CSRF_COOKIE_NAME, '', {
      httpOnly: false,
      secure,
      sameSite,
      partitioned,
      path: '/',
      maxAgeMs: 0,
      expires: expiredDate,
    }),
  );
}
