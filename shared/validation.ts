/**
 * Zero-dependency runtime input validation shared across backend handlers and tests.
 */

import { LIMITS } from './constants.ts';
import type { RoutingStrategy, ThemePreference, UserRole } from './types.ts';

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; fieldErrors: Record<string, string> };

const ID_PATTERN = /^[a-zA-Z0-9_-]{4,80}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEntityId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value.trim());
}

export function sanitizeSingleLine(value: string, maxLength: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxLength);
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isSafeAvatarUrl(value: string): boolean {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateRegisterInput(
  input: unknown,
): ValidationResult<{ email: string; password: string; displayName: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};

  let email = '';
  if (typeof record.email !== 'string') {
    errors.email = 'Укажите email.';
  } else {
    email = normalizeEmail(record.email);
    if (!email || email.length > LIMITS.emailMax || !EMAIL_PATTERN.test(email)) {
      errors.email = 'Укажите корректный email адрес.';
    }
  }

  let password = '';
  if (typeof record.password !== 'string') {
    errors.password = 'Укажите пароль.';
  } else if (record.password.length < LIMITS.passwordMin) {
    errors.password = `Пароль должен содержать минимум ${LIMITS.passwordMin} символов.`;
  } else if (record.password.length > LIMITS.passwordMax) {
    errors.password = `Максимальная длина пароля — ${LIMITS.passwordMax} символов.`;
  } else {
    password = record.password;
  }

  let displayName = '';
  if (typeof record.displayName !== 'string') {
    errors.displayName = 'Укажите имя пользователя.';
  } else {
    displayName = sanitizeSingleLine(record.displayName, LIMITS.displayNameMax);
    if (!displayName) {
      errors.displayName = 'Имя пользователя не может быть пустым.';
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { email, password, displayName } };
}

export function validateBootstrapOwnerInput(
  input: unknown,
): ValidationResult<{ email: string; password: string; displayName: string; setupKey?: string }> {
  const base = validateRegisterInput(input);
  if (!base.ok) return base;

  const record = input as Record<string, unknown>;
  if (record.setupKey !== undefined && record.setupKey !== null && record.setupKey !== '') {
    if (typeof record.setupKey !== 'string') {
      return { ok: false, fieldErrors: { setupKey: 'Ключ настройки должен быть строкой.' } };
    }
    return {
      ok: true,
      value: {
        ...base.value,
        setupKey: record.setupKey.trim(),
      },
    };
  }

  return { ok: true, value: base.value };
}

export function validateLoginInput(
  input: unknown,
): ValidationResult<{ email: string; password: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};

  let email = '';
  if (typeof record.email !== 'string') {
    errors.email = 'Укажите email.';
  } else {
    email = normalizeEmail(record.email);
    if (!email || !EMAIL_PATTERN.test(email)) {
      errors.email = 'Укажите корректный email адрес.';
    }
  }

  let password = '';
  if (typeof record.password !== 'string' || record.password.length === 0) {
    errors.password = 'Укажите пароль.';
  } else if (record.password.length > LIMITS.passwordMax) {
    errors.password = 'Некорректная длина пароля.';
  } else {
    password = record.password;
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { email, password } };
}

export function validateForgotPasswordInput(
  input: unknown,
): ValidationResult<{ email: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  if (typeof record.email !== 'string') {
    return { ok: false, fieldErrors: { email: 'Укажите email.' } };
  }
  const email = normalizeEmail(record.email);
  if (!email || email.length > LIMITS.emailMax || !EMAIL_PATTERN.test(email)) {
    return { ok: false, fieldErrors: { email: 'Укажите корректный email адрес.' } };
  }
  return { ok: true, value: { email } };
}

export function validateResetPasswordInput(
  input: unknown,
): ValidationResult<{ token: string; newPassword: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};

  let token = '';
  if (typeof record.token !== 'string' || record.token.trim().length < 16) {
    errors.token = 'Недействительный токен восстановления.';
  } else {
    token = record.token.trim();
  }

  let newPassword = '';
  if (typeof record.newPassword !== 'string') {
    errors.newPassword = 'Укажите новый пароль.';
  } else if (record.newPassword.length < LIMITS.passwordMin) {
    errors.newPassword = `Пароль должен содержать минимум ${LIMITS.passwordMin} символов.`;
  } else if (record.newPassword.length > LIMITS.passwordMax) {
    errors.newPassword = `Максимальная длина пароля — ${LIMITS.passwordMax} символов.`;
  } else {
    newPassword = record.newPassword;
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { token, newPassword } };
}

export interface UpdateProfileInput {
  displayName?: string;
  bio?: string;
  avatarUrl?: string | null;
  locale?: 'ru' | 'en';
}

export function validateUpdateProfile(input: unknown): ValidationResult<UpdateProfileInput> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const value: UpdateProfileInput = {};

  if (record.displayName !== undefined) {
    if (typeof record.displayName !== 'string') {
      errors.displayName = 'Имя должно быть строкой.';
    } else {
      const cleaned = sanitizeSingleLine(record.displayName, LIMITS.displayNameMax);
      if (!cleaned) {
        errors.displayName = 'Имя не может быть пустым.';
      } else {
        value.displayName = cleaned;
      }
    }
  }

  if (record.bio !== undefined) {
    if (typeof record.bio !== 'string') {
      errors.bio = 'Описание должно быть строкой.';
    } else if (record.bio.length > LIMITS.bioMax) {
      errors.bio = `Максимальная длина описания — ${LIMITS.bioMax} символов.`;
    } else {
      value.bio = record.bio.trim();
    }
  }

  if (record.avatarUrl !== undefined) {
    if (record.avatarUrl === null || record.avatarUrl === '') {
      value.avatarUrl = null;
    } else if (typeof record.avatarUrl !== 'string' || !isSafeAvatarUrl(record.avatarUrl.trim())) {
      errors.avatarUrl = 'Допустимы только URL с протоколом http:// или https://.';
    } else {
      value.avatarUrl = record.avatarUrl.trim();
    }
  }

  if (record.locale !== undefined) {
    if (record.locale !== 'ru' && record.locale !== 'en') {
      errors.locale = 'Поддерживаются только ru или en.';
    } else {
      value.locale = record.locale;
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value };
}

export function validateRoleUpdate(input: unknown): ValidationResult<{ role: Exclude<UserRole, 'OWNER'> }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  if (record.role !== 'USER' && record.role !== 'ADMIN') {
    return {
      ok: false,
      fieldErrors: { role: 'Через API можно назначить только роли USER или ADMIN.' },
    };
  }
  return { ok: true, value: { role: record.role } };
}

export function validateCreateConversation(input: unknown): ValidationResult<{ title?: string }> {
  if (input === undefined || input === null) {
    return { ok: true, value: {} };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }

  const record = input as Record<string, unknown>;
  if (record.title === undefined || record.title === null || record.title === '') {
    return { ok: true, value: {} };
  }
  if (typeof record.title !== 'string') {
    return { ok: false, fieldErrors: { title: 'Название должно быть строкой.' } };
  }

  const cleaned = sanitizeSingleLine(record.title, LIMITS.conversationTitleMax);
  if (!cleaned) {
    return { ok: false, fieldErrors: { title: 'Название не может состоять только из пробелов.' } };
  }
  return { ok: true, value: { title: cleaned } };
}

export function validateRenameConversation(input: unknown): ValidationResult<{ title: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }

  const record = input as Record<string, unknown>;
  if (typeof record.title !== 'string') {
    return { ok: false, fieldErrors: { title: 'Название обязательно и должно быть строкой.' } };
  }

  const cleaned = sanitizeSingleLine(record.title, LIMITS.conversationTitleMax);
  if (!cleaned) {
    return { ok: false, fieldErrors: { title: 'Название не может быть пустым.' } };
  }
  return { ok: true, value: { title: cleaned } };
}

export function validateCreateMessage(input: unknown): ValidationResult<{ content: string }> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }

  const record = input as Record<string, unknown>;
  if (typeof record.content !== 'string') {
    return { ok: false, fieldErrors: { content: 'Текст сообщения должен быть строкой.' } };
  }

  const trimmed = record.content.trim();
  if (!trimmed) {
    return { ok: false, fieldErrors: { content: 'Сообщение не может быть пустым.' } };
  }
  if (trimmed.length > LIMITS.messageContentMax) {
    return {
      ok: false,
      fieldErrors: {
        content: `Максимальная длина сообщения — ${LIMITS.messageContentMax} символов.`,
      },
    };
  }
  return { ok: true, value: { content: trimmed } };
}

const VALID_THEMES: ReadonlySet<string> = new Set<ThemePreference>(['light', 'dark', 'system']);
const VALID_LANGUAGES: ReadonlySet<string> = new Set(['ru', 'en']);
const VALID_STRATEGIES: ReadonlySet<string> = new Set<RoutingStrategy>([
  'single',
  'failover',
  'parallel',
]);

export interface UpdateSettingsInput {
  displayName?: string;
  theme?: ThemePreference;
  preferredLanguage?: 'ru' | 'en';
  compactMode?: boolean;
  defaultRoutingStrategy?: RoutingStrategy;
}

export function validateUpdateSettings(input: unknown): ValidationResult<UpdateSettingsInput> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }

  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const value: UpdateSettingsInput = {};

  if (record.displayName !== undefined) {
    if (typeof record.displayName !== 'string') {
      errors.displayName = 'Имя пользователя должно быть строкой.';
    } else {
      const cleaned = sanitizeSingleLine(record.displayName, LIMITS.displayNameMax);
      if (!cleaned) {
        errors.displayName = 'Имя пользователя не может быть пустым.';
      } else {
        value.displayName = cleaned;
      }
    }
  }

  if (record.theme !== undefined) {
    if (typeof record.theme !== 'string' || !VALID_THEMES.has(record.theme)) {
      errors.theme = 'Тема должна быть light, dark или system.';
    } else {
      value.theme = record.theme as ThemePreference;
    }
  }

  if (record.preferredLanguage !== undefined) {
    if (typeof record.preferredLanguage !== 'string' || !VALID_LANGUAGES.has(record.preferredLanguage)) {
      errors.preferredLanguage = 'Поддерживаются только ru или en.';
    } else {
      value.preferredLanguage = record.preferredLanguage as 'ru' | 'en';
    }
  }

  if (record.compactMode !== undefined) {
    if (typeof record.compactMode !== 'boolean') {
      errors.compactMode = 'Параметр compactMode должен быть булевым значением.';
    } else {
      value.compactMode = record.compactMode;
    }
  }

  if (record.defaultRoutingStrategy !== undefined) {
    if (
      typeof record.defaultRoutingStrategy !== 'string' ||
      !VALID_STRATEGIES.has(record.defaultRoutingStrategy)
    ) {
      errors.defaultRoutingStrategy = 'Стратегия должна быть single, failover или parallel.';
    } else {
      value.defaultRoutingStrategy = record.defaultRoutingStrategy as RoutingStrategy;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, fieldErrors: errors };
  }
  return { ok: true, value };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

export function validateCreateAICoreTask(input: unknown): ValidationResult<{
  prompt: string;
  title?: string;
  conversationId?: string;
  executeImmediately: boolean;
}> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};

  let prompt = '';
  if (typeof record.prompt !== 'string') {
    errors.prompt = 'Укажите текст задачи (prompt).';
  } else {
    prompt = record.prompt.trim();
    if (!prompt) {
      errors.prompt = 'Текст задачи не может быть пустым.';
    } else if (prompt.length > LIMITS.taskPromptMax) {
      errors.prompt = `Максимальная длина задачи — ${LIMITS.taskPromptMax} символов.`;
    }
  }

  let title: string | undefined;
  if (record.title !== undefined && record.title !== null && record.title !== '') {
    if (typeof record.title !== 'string') {
      errors.title = 'Заголовок должен быть строкой.';
    } else {
      const cleaned = sanitizeSingleLine(record.title, LIMITS.taskTitleMax);
      if (cleaned) title = cleaned;
    }
  }

  let conversationId: string | undefined;
  if (record.conversationId !== undefined && record.conversationId !== null && record.conversationId !== '') {
    if (!isValidEntityId(record.conversationId)) {
      errors.conversationId = 'Некорректный идентификатор разговора.';
    } else {
      conversationId = record.conversationId.trim();
    }
  }

  let executeImmediately = true;
  if (record.executeImmediately !== undefined) {
    if (typeof record.executeImmediately !== 'boolean') {
      errors.executeImmediately = 'executeImmediately должен быть булевым значением.';
    } else {
      executeImmediately = record.executeImmediately;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, fieldErrors: errors };
  }
  return { ok: true, value: { prompt, title, conversationId, executeImmediately } };
}

export function validateApprovalDecision(input: unknown): ValidationResult<{
  decision: 'approve' | 'reject';
  note?: string;
}> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, fieldErrors: { body: 'Ожидается JSON-объект.' } };
  }
  const record = input as Record<string, unknown>;
  const errors: Record<string, string> = {};

  let decision: 'approve' | 'reject' = 'reject';
  if (record.decision !== 'approve' && record.decision !== 'reject') {
    errors.decision = 'Допустимые значения decision: approve или reject.';
  } else {
    decision = record.decision;
  }

  let note: string | undefined;
  if (record.note !== undefined && record.note !== null && record.note !== '') {
    if (typeof record.note !== 'string') {
      errors.note = 'Комментарий должен быть строкой.';
    } else {
      const cleaned = sanitizeSingleLine(record.note, LIMITS.approvalNoteMax);
      if (cleaned) note = cleaned;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, fieldErrors: errors };
  }
  return { ok: true, value: { decision, note } };
}

