/**
 * Server-side security configuration loader.
 * Ensures no private keys or tokens are ever leaked or defaulted to insecure literals.
 */

export interface SecurityConfig {
  nodeEnv: 'development' | 'production' | 'test';
  allowedOrigins: string[];
  internalApiKey: string | null;
  ownerSetupKey: string | null;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  authRateLimitMaxAttempts: number;
  authLockoutMs: number;
  sessionTtlMs: number;
  accessSessionTtlMs: number;
  refreshSessionTtlMs: number;
  smtpConfigured: boolean;
}

function parseIntClamped(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

export function loadSecurityConfig(env: NodeJS.ProcessEnv = process.env): SecurityConfig {
  const rawEnv = env.NODE_ENV;
  const nodeEnv: SecurityConfig['nodeEnv'] =
    rawEnv === 'production' || rawEnv === 'test' ? rawEnv : 'development';

  const parsedOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.startsWith('http://') || origin.startsWith('https://'));

  if (env.APP_URL && (env.APP_URL.startsWith('http://') || env.APP_URL.startsWith('https://'))) {
    if (!parsedOrigins.includes(env.APP_URL)) {
      parsedOrigins.push(env.APP_URL);
    }
  }

  if (nodeEnv === 'development' && !parsedOrigins.includes('http://localhost:3000')) {
    parsedOrigins.push('http://localhost:3000');
  }

  const trimmedInternalKey = env.XQELON_INTERNAL_API_KEY?.trim() ?? '';
  const trimmedOwnerKey = env.XQELON_OWNER_SETUP_KEY?.trim() ?? '';
  const sessionTtlHours = parseIntClamped(env.SESSION_TTL_HOURS, 24, 1, 720);
  const accessSessionTtlMinutes = parseIntClamped(env.ACCESS_SESSION_TTL_MINUTES, 60, 5, 1440);
  const refreshSessionTtlDays = parseIntClamped(env.REFRESH_SESSION_TTL_DAYS, 7, 1, 90);
  const lockoutMinutes = parseIntClamped(env.AUTH_LOCKOUT_MINUTES, 15, 1, 120);

  return {
    nodeEnv,
    allowedOrigins: parsedOrigins,
    internalApiKey: trimmedInternalKey.length > 0 ? trimmedInternalKey : null,
    ownerSetupKey: trimmedOwnerKey.length > 0 ? trimmedOwnerKey : null,
    rateLimitWindowMs: parseIntClamped(env.RATE_LIMIT_WINDOW_MS, 60_000, 1000, 3_600_000),
    rateLimitMaxRequests: parseIntClamped(env.RATE_LIMIT_MAX_REQUESTS, 120, 10, 10_000),
    authRateLimitMaxAttempts: parseIntClamped(env.AUTH_RATE_LIMIT_MAX_ATTEMPTS, 10, 3, 200),
    authLockoutMs: lockoutMinutes * 60_000,
    sessionTtlMs: sessionTtlHours * 3_600_000,
    accessSessionTtlMs: accessSessionTtlMinutes * 60_000,
    refreshSessionTtlMs: refreshSessionTtlDays * 24 * 3_600_000,
    smtpConfigured: Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim()),
  };
}
