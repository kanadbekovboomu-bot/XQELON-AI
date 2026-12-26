/**
 * Real parameterized PostgreSQL implementation of WorkspaceRepository.
 * Uses pg.Pool with $1..$N parameter binding — zero string interpolation in SQL.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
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
import { checkPostgresReadiness } from './pool.ts';
import type {
  CreateLogInput,
  RepositoryHealthStatus,
  StoredSessionRecord,
  StoredUserRecord,
  WorkspaceRepository,
} from '../repositories/contracts.ts';

function makePreview(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > 96 ? `${singleLine.slice(0, 93)}...` : singleLine;
}

function deriveTitleFromMessage(content: string): string {
  const singleLine = content.replace(/\s+/g, ' ').trim();
  if (!singleLine) return 'Новый разговор';
  return singleLine.length > 48 ? `${singleLine.slice(0, 45)}...` : singleLine;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function mapUserRow(row: Record<string, unknown>): UserAccountDTO {
  const id = String(row.id);
  const displayName = String(row.display_name ?? row.email ?? 'Пользователь');
  return {
    id,
    email: String(row.email),
    role: row.role as UserRole,
    isActive: Boolean(row.is_active),
    emailVerified: Boolean(row.email_verified),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    lastLoginAt: row.last_login_at ? toIso(row.last_login_at) : null,
    profile: {
      userId: id,
      displayName,
      bio: String(row.bio ?? ''),
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      locale: row.locale === 'en' ? 'en' : 'ru',
      updatedAt: toIso(row.profile_updated_at ?? row.updated_at),
    },
  };
}

export class PostgresWorkspaceRepository implements WorkspaceRepository {
  readonly mode = 'postgresql' as const;

  constructor(private readonly pool: Pool) {}

  async checkHealth(): Promise<RepositoryHealthStatus> {
    return checkPostgresReadiness(this.pool);
  }

  async hasOwner(): Promise<boolean> {
    const res = await this.pool.query('SELECT 1 FROM users WHERE role = $1 LIMIT 1', ['OWNER']);
    return res.rowCount !== null && res.rowCount > 0;
  }

  async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const res = await this.pool.query(
      `SELECT u.*, p.display_name, p.bio, p.avatar_url, p.locale, p.updated_at AS profile_updated_at
       FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.id
       WHERE LOWER(u.email) = LOWER($1)
       LIMIT 1`,
      [email],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    const account = mapUserRow(row);
    return {
      ...account,
      passwordHash: String(row.password_hash ?? ''),
    };
  }

  async findUserById(userId: string): Promise<UserAccountDTO | null> {
    const res = await this.pool.query(
      `SELECT u.*, p.display_name, p.bio, p.avatar_url, p.locale, p.updated_at AS profile_updated_at
       FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.id
       WHERE u.id = $1
       LIMIT 1`,
      [userId],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? mapUserRow(row) : null;
  }

  async listUsers(): Promise<UserAccountDTO[]> {
    const res = await this.pool.query(
      `SELECT u.*, p.display_name, p.bio, p.avatar_url, p.locale, p.updated_at AS profile_updated_at
       FROM users u
       LEFT JOIN user_profiles p ON p.user_id = u.id
       ORDER BY u.created_at ASC
       LIMIT 200`,
    );
    return res.rows.map((row) => mapUserRow(row as Record<string, unknown>));
  }

  async createUser(params: {
    email: string;
    passwordHash: string;
    displayName: string;
    role: UserRole;
  }): Promise<UserAccountDTO> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const userId = randomUUID();
      const normalizedEmail = params.email.trim().toLowerCase();
      await client.query(
        `INSERT INTO users (id, email, password_hash, role)
         VALUES ($1, $2, $3, $4)`,
        [userId, normalizedEmail, params.passwordHash, params.role],
      );
      await client.query(
        `INSERT INTO user_profiles (user_id, display_name, bio, locale)
         VALUES ($1, $2, '', 'ru')`,
        [userId, params.displayName],
      );
      await client.query(
        `INSERT INTO user_settings (user_id, display_name)
         VALUES ($1, $2)`,
        [userId, params.displayName],
      );
      await client.query('COMMIT');
      const created = await this.findUserById(userId);
      if (!created) throw new Error('User creation readback failed.');
      return created;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateLastLogin(userId: string): Promise<void> {
    await this.pool.query('UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1', [
      userId,
    ]);
  }

  async updateUserRole(
    userId: string,
    role: Exclude<UserRole, 'OWNER'>,
  ): Promise<UserAccountDTO | null> {
    const res = await this.pool.query(
      `UPDATE users SET role = $1, updated_at = NOW()
       WHERE id = $2 AND role <> 'OWNER'
       RETURNING id`,
      [role, userId],
    );
    if (!res.rowCount) return null;
    return this.findUserById(userId);
  }

  async updateProfile(userId: string, patch: UpdateProfileInput): Promise<UserProfileDTO | null> {
    const existing = await this.findUserById(userId);
    if (!existing) return null;

    const displayName = patch.displayName ?? existing.profile.displayName;
    const bio = patch.bio ?? existing.profile.bio;
    const avatarUrl = patch.avatarUrl !== undefined ? patch.avatarUrl : existing.profile.avatarUrl;
    const locale = patch.locale ?? existing.profile.locale;

    const res = await this.pool.query(
      `UPDATE user_profiles
       SET display_name = $1, bio = $2, avatar_url = $3, locale = $4, updated_at = NOW()
       WHERE user_id = $5
       RETURNING user_id, display_name, bio, avatar_url, locale, updated_at`,
      [displayName, bio, avatarUrl, locale, userId],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;

    if (patch.displayName !== undefined) {
      await this.pool.query(
        'UPDATE user_settings SET display_name = $1, updated_at = NOW() WHERE user_id = $2',
        [displayName, userId],
      );
    }

    return {
      userId: String(row.user_id),
      displayName: String(row.display_name),
      bio: String(row.bio),
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      locale: row.locale === 'en' ? 'en' : 'ru',
      updatedAt: toIso(row.updated_at),
    };
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.pool.query(
      'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
      [passwordHash, userId],
    );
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
    const id = randomUUID();
    const res = await this.pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, refresh_token_hash, refresh_expires_at, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        id,
        params.userId,
        params.tokenHash,
        params.refreshTokenHash ?? null,
        params.refreshExpiresAt ?? null,
        params.ipAddress ?? null,
        params.userAgent ?? null,
        params.expiresAt,
      ],
    );
    const row = res.rows[0] as Record<string, unknown>;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      tokenHash: String(row.token_hash),
      refreshTokenHash: row.refresh_token_hash ? String(row.refresh_token_hash) : null,
      refreshExpiresAt: row.refresh_expires_at ? toIso(row.refresh_expires_at) : null,
      ipAddress: row.ip_address ? String(row.ip_address) : null,
      userAgent: row.user_agent ? String(row.user_agent) : null,
      createdAt: toIso(row.created_at),
      expiresAt: toIso(row.expires_at),
      revokedAt: row.revoked_at ? toIso(row.revoked_at) : null,
    };
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: StoredSessionRecord; user: UserAccountDTO } | null> {
    const res = await this.pool.query(
      `SELECT s.id AS session_id, s.user_id AS session_user_id, s.token_hash,
              s.refresh_token_hash, s.refresh_expires_at, s.ip_address,
              s.user_agent, s.created_at AS session_created_at, s.expires_at, s.revoked_at,
              u.*, p.display_name, p.bio, p.avatar_url, p.locale, p.updated_at AS profile_updated_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       LEFT JOIN user_profiles p ON p.user_id = u.id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
         AND u.is_active = TRUE
       LIMIT 1`,
      [tokenHash],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;

    return {
      session: {
        id: String(row.session_id),
        userId: String(row.session_user_id),
        tokenHash: String(row.token_hash),
        refreshTokenHash: row.refresh_token_hash ? String(row.refresh_token_hash) : null,
        refreshExpiresAt: row.refresh_expires_at ? toIso(row.refresh_expires_at) : null,
        ipAddress: row.ip_address ? String(row.ip_address) : null,
        userAgent: row.user_agent ? String(row.user_agent) : null,
        createdAt: toIso(row.session_created_at),
        expiresAt: toIso(row.expires_at),
        revokedAt: row.revoked_at ? toIso(row.revoked_at) : null,
      },
      user: mapUserRow(row),
    };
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE sessions
         SET token_hash = $1,
             expires_at = $2,
             refresh_token_hash = $3,
             refresh_expires_at = $4,
             ip_address = COALESCE($5, ip_address),
             user_agent = COALESCE($6, user_agent)
         WHERE refresh_token_hash = $7
           AND revoked_at IS NULL
           AND refresh_expires_at > NOW()
           AND EXISTS (
             SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.is_active = TRUE
           )
         RETURNING id, user_id`,
        [
          params.newTokenHash,
          params.newExpiresAt,
          params.newRefreshTokenHash,
          params.newRefreshExpiresAt,
          params.ipAddress ?? null,
          params.userAgent ?? null,
          params.currentRefreshTokenHash,
        ],
      );
      if (!updated.rowCount) {
        await client.query('ROLLBACK');
        return null;
      }
      await client.query('COMMIT');
      return this.findActiveSessionByTokenHash(params.newTokenHash);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.pool.query('UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1', [
      tokenHash,
    ]);
  }

  async revokeSessionByRefreshTokenHash(refreshTokenHash: string): Promise<void> {
    await this.pool.query(
      'UPDATE sessions SET revoked_at = NOW() WHERE refresh_token_hash = $1',
      [refreshTokenHash],
    );
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    await this.pool.query(
      'UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
  }

  async createPasswordResetToken(params: {
    userId: string;
    tokenHash: string;
    expiresAt: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), params.userId, params.tokenHash, params.expiresAt],
    );
  }

  async consumePasswordResetToken(tokenHash: string): Promise<{ userId: string } | null> {
    const res = await this.pool.query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING user_id`,
      [tokenHash],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? { userId: String(row.user_id) } : null;
  }

  async listConversations(userId: string, searchQuery?: string): Promise<ConversationDTO[]> {
    const q = searchQuery?.trim();
    const res = q
      ? await this.pool.query(
          `SELECT c.id, c.user_id, c.title, c.created_at, c.updated_at,
                  COUNT(m.id)::int AS message_count,
                  (SELECT content FROM messages lm WHERE lm.conversation_id = c.id AND lm.user_id = $1 ORDER BY lm.created_at DESC LIMIT 1) AS last_content
           FROM conversations c
           LEFT JOIN messages m ON m.conversation_id = c.id AND m.user_id = $1
           WHERE c.user_id = $1
             AND (c.title ILIKE $2 OR EXISTS (
               SELECT 1 FROM messages sm WHERE sm.conversation_id = c.id AND sm.user_id = $1 AND sm.content ILIKE $2
             ))
           GROUP BY c.id
           ORDER BY c.updated_at DESC
           LIMIT $3`,
          [userId, `%${q}%`, LIMITS.maxConversationsPerList],
        )
      : await this.pool.query(
          `SELECT c.id, c.user_id, c.title, c.created_at, c.updated_at,
                  COUNT(m.id)::int AS message_count,
                  (SELECT content FROM messages lm WHERE lm.conversation_id = c.id AND lm.user_id = $1 ORDER BY lm.created_at DESC LIMIT 1) AS last_content
           FROM conversations c
           LEFT JOIN messages m ON m.conversation_id = c.id AND m.user_id = $1
           WHERE c.user_id = $1
           GROUP BY c.id
           ORDER BY c.updated_at DESC
           LIMIT $2`,
          [userId, LIMITS.maxConversationsPerList],
        );

    return res.rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
      messageCount: Number(row.message_count ?? 0),
      lastMessagePreview: row.last_content ? makePreview(String(row.last_content)) : null,
    }));
  }

  async getConversationById(userId: string, id: string): Promise<ConversationDetailDTO | null> {
    const convRes = await this.pool.query(
      'SELECT * FROM conversations WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId],
    );
    const conv = convRes.rows[0] as Record<string, unknown> | undefined;
    if (!conv) return null;

    const msgRes = await this.pool.query(
      `SELECT * FROM messages WHERE conversation_id = $1 AND user_id = $2
       ORDER BY created_at ASC LIMIT $3`,
      [id, userId, LIMITS.maxMessagesPerList],
    );

    const messages: MessageDTO[] = msgRes.rows.map((m) => ({
      id: String(m.id),
      conversationId: String(m.conversation_id),
      userId: String(m.user_id),
      role: m.role as MessageDTO['role'],
      content: String(m.content),
      status: m.status as MessageDTO['status'],
      providerId: m.provider_id ? String(m.provider_id) : null,
      modelId: m.model_id ? String(m.model_id) : null,
      createdAt: toIso(m.created_at),
    }));

    const last = messages[messages.length - 1];
    return {
      id: String(conv.id),
      userId: String(conv.user_id),
      title: String(conv.title),
      createdAt: toIso(conv.created_at),
      updatedAt: toIso(conv.updated_at),
      messageCount: messages.length,
      lastMessagePreview: last ? makePreview(last.content) : null,
      messages,
    };
  }

  async createConversation(userId: string, title?: string): Promise<ConversationDetailDTO> {
    const id = `conv_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const safeTitle = title?.trim() || 'Новый разговор';
    const res = await this.pool.query(
      `INSERT INTO conversations (id, user_id, title)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [id, userId, safeTitle],
    );
    const row = res.rows[0] as Record<string, unknown>;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
      messageCount: 0,
      lastMessagePreview: null,
      messages: [],
    };
  }

  async renameConversation(
    userId: string,
    id: string,
    title: string,
  ): Promise<ConversationDTO | null> {
    const res = await this.pool.query(
      `UPDATE conversations SET title = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3
       RETURNING *`,
      [title.trim(), id, userId],
    );
    if (!res.rowCount) return null;
    const detail = await this.getConversationById(userId, id);
    if (!detail) return null;
    const { messages: _ignored, ...summary } = detail;
    return summary;
  }

  async deleteConversation(userId: string, id: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM conversations WHERE id = $1 AND user_id = $2',
      [id, userId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async clearAllConversations(userId: string): Promise<void> {
    await this.pool.query('DELETE FROM conversations WHERE user_id = $1', [userId]);
  }

  async appendUserMessage(
    userId: string,
    conversationId: string,
    content: string,
  ): Promise<{ conversation: ConversationDTO; message: MessageDTO } | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const convRes = await client.query(
        'SELECT * FROM conversations WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [conversationId, userId],
      );
      const conv = convRes.rows[0] as Record<string, unknown> | undefined;
      if (!conv) {
        await client.query('ROLLBACK');
        return null;
      }

      const msgId = `msg_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const msgRes = await client.query(
        `INSERT INTO messages (id, conversation_id, user_id, role, content, status)
         VALUES ($1, $2, $3, 'user', $4, 'pending_core')
         RETURNING *`,
        [msgId, conversationId, userId, content],
      );
      const msgRow = msgRes.rows[0] as Record<string, unknown>;

      const countRes = await client.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM messages WHERE conversation_id = $1 AND user_id = $2',
        [conversationId, userId],
      );
      const count = Number.parseInt(countRes.rows[0]?.count ?? '1', 10);
      const nextTitle =
        count === 1 && conv.title === 'Новый разговор'
          ? deriveTitleFromMessage(content)
          : String(conv.title);

      const updatedConvRes = await client.query(
        `UPDATE conversations SET title = $1, updated_at = NOW()
         WHERE id = $2 AND user_id = $3
         RETURNING *`,
        [nextTitle, conversationId, userId],
      );
      await client.query('COMMIT');

      const updatedConv = updatedConvRes.rows[0] as Record<string, unknown>;
      return {
        conversation: {
          id: String(updatedConv.id),
          userId: String(updatedConv.user_id),
          title: String(updatedConv.title),
          createdAt: toIso(updatedConv.created_at),
          updatedAt: toIso(updatedConv.updated_at),
          messageCount: count,
          lastMessagePreview: makePreview(content),
        },
        message: {
          id: String(msgRow.id),
          conversationId: String(msgRow.conversation_id),
          userId: String(msgRow.user_id),
          role: 'user',
          content: String(msgRow.content),
          status: 'pending_core',
          providerId: null,
          modelId: null,
          createdAt: toIso(msgRow.created_at),
        },
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getSettings(userId: string): Promise<UserSettingsDTO> {
    const res = await this.pool.query(
      'SELECT * FROM user_settings WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      const inserted = await this.pool.query(
        'INSERT INTO user_settings (user_id) VALUES ($1) RETURNING *',
        [userId],
      );
      const created = inserted.rows[0] as Record<string, unknown>;
      return {
        userId: String(created.user_id),
        displayName: String(created.display_name),
        theme: created.theme as UserSettingsDTO['theme'],
        preferredLanguage: created.preferred_language === 'en' ? 'en' : 'ru',
        compactMode: Boolean(created.compact_mode),
        defaultRoutingStrategy: created.default_routing_strategy as UserSettingsDTO['defaultRoutingStrategy'],
        updatedAt: toIso(created.updated_at),
      };
    }
    return {
      userId: String(row.user_id),
      displayName: String(row.display_name),
      theme: row.theme as UserSettingsDTO['theme'],
      preferredLanguage: row.preferred_language === 'en' ? 'en' : 'ru',
      compactMode: Boolean(row.compact_mode),
      defaultRoutingStrategy: row.default_routing_strategy as UserSettingsDTO['defaultRoutingStrategy'],
      updatedAt: toIso(row.updated_at),
    };
  }

  async updateSettings(userId: string, patch: UpdateSettingsInput): Promise<UserSettingsDTO> {
    const current = await this.getSettings(userId);
    const next: UserSettingsDTO = {
      ...current,
      ...patch,
    };
    const res = await this.pool.query(
      `UPDATE user_settings
       SET display_name = $1, theme = $2, preferred_language = $3,
           compact_mode = $4, default_routing_strategy = $5, updated_at = NOW()
       WHERE user_id = $6
       RETURNING *`,
      [
        next.displayName,
        next.theme,
        next.preferredLanguage,
        next.compactMode,
        next.defaultRoutingStrategy,
        userId,
      ],
    );
    const row = res.rows[0] as Record<string, unknown>;
    return {
      userId: String(row.user_id),
      displayName: String(row.display_name),
      theme: row.theme as UserSettingsDTO['theme'],
      preferredLanguage: row.preferred_language === 'en' ? 'en' : 'ru',
      compactMode: Boolean(row.compact_mode),
      defaultRoutingStrategy: row.default_routing_strategy as UserSettingsDTO['defaultRoutingStrategy'],
      updatedAt: toIso(row.updated_at),
    };
  }

  async listApiProviders(env: NodeJS.ProcessEnv = process.env): Promise<ApiProviderConfigDTO[]> {
    const res = await this.pool.query('SELECT * FROM api_providers ORDER BY priority ASC');
    return res.rows.map((row) => {
      const envKeyName = row.env_key_name ? String(row.env_key_name) : null;
      return {
        id: String(row.id),
        name: String(row.name),
        providerKind: row.provider_kind as ApiProviderConfigDTO['providerKind'],
        officialApiType: String(row.official_api_type),
        envKeyName,
        enabled: Boolean(row.enabled),
        keyConfigured: envKeyName ? isRealEnvKeyPresent(env[envKeyName]) : false,
        priority: Number(row.priority ?? 100),
        updatedAt: toIso(row.updated_at),
      };
    });
  }

  async writeLog(entry: CreateLogInput): Promise<void> {
    await this.pool.query(
      `INSERT INTO system_logs (id, level, category, message, request_id, user_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        randomUUID(),
        entry.level,
        entry.category,
        entry.message,
        entry.requestId ?? null,
        entry.userId ?? null,
        JSON.stringify(entry.metadata ?? {}),
      ],
    );
  }

  async listLogs(limit = 50): Promise<SystemLogDTO[]> {
    const clamped = Math.min(Math.max(limit, 1), LIMITS.maxLogsPerList);
    const res = await this.pool.query(
      'SELECT * FROM system_logs ORDER BY created_at DESC LIMIT $1',
      [clamped],
    );
    return res.rows.map((row) => ({
      id: String(row.id),
      level: row.level as SystemLogDTO['level'],
      category: String(row.category),
      message: String(row.message),
      requestId: row.request_id ? String(row.request_id) : null,
      userId: row.user_id ? String(row.user_id) : null,
      metadata: (row.metadata as SystemLogDTO['metadata']) ?? {},
      createdAt: toIso(row.created_at),
    }));
  }
}
