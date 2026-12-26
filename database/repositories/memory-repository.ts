/**
 * Runtime memory repository used ONLY when PostgreSQL environment variables (PG_*)
 * are not yet configured in the environment. Explicitly reports mode: 'memory_until_pg_configured'.
 * Mirrors every constraint of PostgresWorkspaceRepository including strict per-user isolation,
 * single-OWNER invariant, hashed session tokens, and single-use password reset tokens.
 */

import { randomUUID } from 'node:crypto';
import { LIMITS } from '../../shared/constants.ts';
import type {
  ApiProviderConfigDTO,
  ConversationDTO,
  ConversationDetailDTO,
  MessageDTO,
  SystemLogDTO,
  UserAccountDTO,
  UserProfileDTO,
  UserRole,
  UserSettingsDTO,
} from '../../shared/types.ts';
import type { UpdateProfileInput, UpdateSettingsInput } from '../../shared/validation.ts';
import { isRealEnvKeyPresent } from '../../ai-core/providers/registry.ts';
import type {
  CreateLogInput,
  StoredSessionRecord,
  StoredUserRecord,
  WorkspaceRepository,
} from './contracts.ts';

interface StoredConversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: MessageDTO[];
}

interface StoredResetToken {
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
}

function makePreview(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > 96 ? `${singleLine.slice(0, 93)}...` : singleLine;
}

function deriveTitleFromMessage(content: string): string {
  const singleLine = content.replace(/\s+/g, ' ').trim();
  if (!singleLine) return 'Новый разговор';
  return singleLine.length > 48 ? `${singleLine.slice(0, 45)}...` : singleLine;
}

function toPublicUser(user: StoredUserRecord): UserAccountDTO {
  const { passwordHash: _omitted, ...publicUser } = user;
  return {
    ...publicUser,
    profile: { ...publicUser.profile },
  };
}

function toConversationSummary(conv: StoredConversation): ConversationDTO {
  const lastMsg = conv.messages[conv.messages.length - 1];
  return {
    id: conv.id,
    userId: conv.userId,
    title: conv.title,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    messageCount: conv.messages.length,
    lastMessagePreview: lastMsg ? makePreview(lastMsg.content) : null,
  };
}

export class MemoryWorkspaceRepository implements WorkspaceRepository {
  readonly mode = 'memory_until_pg_configured' as const;

  private users = new Map<string, StoredUserRecord>();
  private sessions = new Map<string, StoredSessionRecord>();
  private resetTokens = new Map<string, StoredResetToken>();
  private conversations = new Map<string, StoredConversation>();
  private settings = new Map<string, UserSettingsDTO>();
  private logs: SystemLogDTO[] = [];

  async checkHealth(): Promise<{ connected: boolean }> {
    return { connected: false };
  }

  async hasOwner(): Promise<boolean> {
    for (const user of this.users.values()) {
      if (user.role === 'OWNER') return true;
    }
    return false;
  }

  async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const target = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === target) {
        return { ...user, profile: { ...user.profile } };
      }
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserAccountDTO | null> {
    const user = this.users.get(userId);
    return user ? toPublicUser(user) : null;
  }

  async listUsers(): Promise<UserAccountDTO[]> {
    return Array.from(this.users.values())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(toPublicUser);
  }

  async createUser(params: {
    email: string;
    passwordHash: string;
    displayName: string;
    role: UserRole;
  }): Promise<UserAccountDTO> {
    const normalized = params.email.trim().toLowerCase();
    if (await this.findUserByEmail(normalized)) {
      const err = new Error('User with this email already exists.') as Error & { code?: string };
      err.code = '23505';
      throw err;
    }
    if (params.role === 'OWNER' && (await this.hasOwner())) {
      const err = new Error('OWNER account already exists.') as Error & { code?: string };
      err.code = '23505';
      throw err;
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    const user: StoredUserRecord = {
      id,
      email: normalized,
      passwordHash: params.passwordHash,
      role: params.role,
      isActive: true,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
      profile: {
        userId: id,
        displayName: params.displayName,
        bio: '',
        avatarUrl: null,
        locale: 'ru',
        updatedAt: now,
      },
    };
    this.users.set(id, user);
    this.settings.set(id, {
      userId: id,
      displayName: params.displayName,
      theme: 'system',
      preferredLanguage: 'ru',
      compactMode: false,
      defaultRoutingStrategy: 'single',
      updatedAt: now,
    });
    return toPublicUser(user);
  }

  async updateLastLogin(userId: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) return;
    const now = new Date().toISOString();
    user.lastLoginAt = now;
    user.updatedAt = now;
  }

  async updateUserRole(
    userId: string,
    role: Exclude<UserRole, 'OWNER'>,
  ): Promise<UserAccountDTO | null> {
    const user = this.users.get(userId);
    if (!user || user.role === 'OWNER') return null;
    user.role = role;
    user.updatedAt = new Date().toISOString();
    return toPublicUser(user);
  }

  async updateProfile(userId: string, patch: UpdateProfileInput): Promise<UserProfileDTO | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    const now = new Date().toISOString();
    user.profile = {
      ...user.profile,
      ...patch,
      updatedAt: now,
    };
    user.updatedAt = now;
    if (patch.displayName !== undefined) {
      const existingSettings = this.settings.get(userId);
      if (existingSettings) {
        existingSettings.displayName = patch.displayName;
        existingSettings.updatedAt = now;
      }
    }
    return { ...user.profile };
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) return;
    user.passwordHash = passwordHash;
    user.updatedAt = new Date().toISOString();
  }

  async createSession(params: {
    userId: string;
    tokenHash: string;
    expiresAt: string;
    refreshTokenHash?: string | null;
    refreshExpiresAt?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<StoredSessionRecord> {
    const session: StoredSessionRecord = {
      id: randomUUID(),
      userId: params.userId,
      tokenHash: params.tokenHash,
      refreshTokenHash: params.refreshTokenHash ?? null,
      refreshExpiresAt: params.refreshExpiresAt ?? null,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      createdAt: new Date().toISOString(),
      expiresAt: params.expiresAt,
      revokedAt: null,
    };
    this.sessions.set(params.tokenHash, session);
    return { ...session };
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: StoredSessionRecord; user: UserAccountDTO } | null> {
    const session = this.sessions.get(tokenHash);
    if (!session || session.revokedAt) return null;
    if (Date.parse(session.expiresAt) <= Date.now()) return null;
    const user = this.users.get(session.userId);
    if (!user || !user.isActive) return null;
    return { session: { ...session }, user: toPublicUser(user) };
  }

  async rotateSessionTokens(params: {
    currentRefreshTokenHash: string;
    newTokenHash: string;
    newExpiresAt: string;
    newRefreshTokenHash: string;
    newRefreshExpiresAt: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ session: StoredSessionRecord; user: UserAccountDTO } | null> {
    for (const [oldKey, session] of this.sessions.entries()) {
      if (session.refreshTokenHash !== params.currentRefreshTokenHash) continue;
      if (session.revokedAt) return null;
      if (!session.refreshExpiresAt || Date.parse(session.refreshExpiresAt) <= Date.now()) {
        return null;
      }
      const user = this.users.get(session.userId);
      if (!user || !user.isActive) return null;

      this.sessions.delete(oldKey);
      session.tokenHash = params.newTokenHash;
      session.expiresAt = params.newExpiresAt;
      session.refreshTokenHash = params.newRefreshTokenHash;
      session.refreshExpiresAt = params.newRefreshExpiresAt;
      if (params.ipAddress !== undefined) session.ipAddress = params.ipAddress ?? null;
      if (params.userAgent !== undefined) session.userAgent = params.userAgent ?? null;
      this.sessions.set(params.newTokenHash, session);

      return { session: { ...session }, user: toPublicUser(user) };
    }
    return null;
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    const session = this.sessions.get(tokenHash);
    if (session) session.revokedAt = new Date().toISOString();
  }

  async revokeSessionByRefreshTokenHash(refreshTokenHash: string): Promise<void> {
    const now = new Date().toISOString();
    for (const session of this.sessions.values()) {
      if (session.refreshTokenHash === refreshTokenHash && !session.revokedAt) {
        session.revokedAt = now;
      }
    }
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const session of this.sessions.values()) {
      if (session.userId === userId && !session.revokedAt) {
        session.revokedAt = now;
      }
    }
  }

  async createPasswordResetToken(params: {
    userId: string;
    tokenHash: string;
    expiresAt: string;
  }): Promise<void> {
    this.resetTokens.set(params.tokenHash, {
      userId: params.userId,
      tokenHash: params.tokenHash,
      expiresAt: params.expiresAt,
      usedAt: null,
    });
  }

  async consumePasswordResetToken(tokenHash: string): Promise<{ userId: string } | null> {
    const entry = this.resetTokens.get(tokenHash);
    if (!entry || entry.usedAt) return null;
    if (Date.parse(entry.expiresAt) <= Date.now()) return null;
    entry.usedAt = new Date().toISOString();
    return { userId: entry.userId };
  }

  async listConversations(userId: string, searchQuery?: string): Promise<ConversationDTO[]> {
    const query = searchQuery?.trim().toLowerCase() ?? '';
    const items = Array.from(this.conversations.values()).filter((conv) => conv.userId === userId);
    const filtered = query
      ? items.filter(
          (conv) =>
            conv.title.toLowerCase().includes(query) ||
            conv.messages.some((msg) => msg.content.toLowerCase().includes(query)),
        )
      : items;

    return filtered
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, LIMITS.maxConversationsPerList)
      .map(toConversationSummary);
  }

  async getConversationById(userId: string, id: string): Promise<ConversationDetailDTO | null> {
    const conv = this.conversations.get(id);
    if (!conv || conv.userId !== userId) return null;
    return {
      ...toConversationSummary(conv),
      messages: conv.messages.slice(-LIMITS.maxMessagesPerList).map((msg) => ({ ...msg })),
    };
  }

  async createConversation(userId: string, title?: string): Promise<ConversationDetailDTO> {
    const now = new Date().toISOString();
    const id = `conv_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const conv: StoredConversation = {
      id,
      userId,
      title: title?.trim() || 'Новый разговор',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.conversations.set(id, conv);
    return {
      ...toConversationSummary(conv),
      messages: [],
    };
  }

  async renameConversation(
    userId: string,
    id: string,
    title: string,
  ): Promise<ConversationDTO | null> {
    const conv = this.conversations.get(id);
    if (!conv || conv.userId !== userId) return null;
    conv.title = title.trim();
    conv.updatedAt = new Date().toISOString();
    return toConversationSummary(conv);
  }

  async deleteConversation(userId: string, id: string): Promise<boolean> {
    const conv = this.conversations.get(id);
    if (!conv || conv.userId !== userId) return false;
    return this.conversations.delete(id);
  }

  async clearAllConversations(userId: string): Promise<void> {
    for (const [id, conv] of this.conversations.entries()) {
      if (conv.userId === userId) this.conversations.delete(id);
    }
  }

  async appendUserMessage(
    userId: string,
    conversationId: string,
    content: string,
  ): Promise<{ conversation: ConversationDTO; message: MessageDTO } | null> {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) return null;

    const now = new Date().toISOString();
    const message: MessageDTO = {
      id: `msg_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      conversationId,
      userId,
      role: 'user',
      content,
      status: 'pending_core',
      providerId: null,
      modelId: null,
      createdAt: now,
    };
    conv.messages.push(message);
    if (conv.messages.length === 1 && conv.title === 'Новый разговор') {
      conv.title = deriveTitleFromMessage(content);
    }
    conv.updatedAt = now;

    return {
      conversation: toConversationSummary(conv),
      message: { ...message },
    };
  }

  async getSettings(userId: string): Promise<UserSettingsDTO> {
    const existing = this.settings.get(userId);
    if (existing) return { ...existing };
    const user = this.users.get(userId);
    const created: UserSettingsDTO = {
      userId,
      displayName: user?.profile.displayName ?? 'Пользователь',
      theme: 'system',
      preferredLanguage: 'ru',
      compactMode: false,
      defaultRoutingStrategy: 'single',
      updatedAt: new Date().toISOString(),
    };
    this.settings.set(userId, created);
    return { ...created };
  }

  async updateSettings(userId: string, patch: UpdateSettingsInput): Promise<UserSettingsDTO> {
    const current = await this.getSettings(userId);
    const updated: UserSettingsDTO = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.settings.set(userId, updated);
    return { ...updated };
  }

  async listApiProviders(env: NodeJS.ProcessEnv = process.env): Promise<ApiProviderConfigDTO[]> {
    const now = new Date().toISOString();
    const defs: Array<{
      id: string;
      name: string;
      providerKind: ApiProviderConfigDTO['providerKind'];
      officialApiType: string;
      envKeyName: string | null;
      priority: number;
    }> = [
      {
        id: 'xqelon-core',
        name: 'XQELON AI Core',
        providerKind: 'internal_core',
        officialApiType: 'Internal Engine (Stage 4+)',
        envKeyName: null,
        priority: 1,
      },
      {
        id: 'google-gemini',
        name: 'Google Gemini API',
        providerKind: 'external_official_api',
        officialApiType: '@google/genai',
        envKeyName: 'GEMINI_API_KEY',
        priority: 10,
      },
      {
        id: 'openai',
        name: 'OpenAI Responses API',
        providerKind: 'external_official_api',
        officialApiType: 'Official SDK / REST',
        envKeyName: 'OPENAI_API_KEY',
        priority: 20,
      },
      {
        id: 'anthropic',
        name: 'Anthropic Messages API',
        providerKind: 'external_official_api',
        officialApiType: 'Official SDK / REST',
        envKeyName: 'ANTHROPIC_API_KEY',
        priority: 30,
      },
    ];
    return defs.map((def) => ({
      ...def,
      enabled: false,
      keyConfigured: def.envKeyName ? isRealEnvKeyPresent(env[def.envKeyName]) : false,
      updatedAt: now,
    }));
  }

  async writeLog(entry: CreateLogInput): Promise<void> {
    this.logs.unshift({
      id: randomUUID(),
      level: entry.level,
      category: entry.category,
      message: entry.message,
      requestId: entry.requestId ?? null,
      userId: entry.userId ?? null,
      metadata: entry.metadata ?? {},
      createdAt: new Date().toISOString(),
    });
    if (this.logs.length > 1000) {
      this.logs.length = 1000;
    }
  }

  async listLogs(limit = 50): Promise<SystemLogDTO[]> {
    const clamped = Math.min(Math.max(limit, 1), LIMITS.maxLogsPerList);
    return this.logs.slice(0, clamped).map((l) => ({ ...l, metadata: { ...l.metadata } }));
  }
}
