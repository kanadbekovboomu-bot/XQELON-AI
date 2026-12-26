/**
 * Repository contracts decoupling backend routes from the underlying storage engine.
 * Implemented by both PostgresWorkspaceRepository (PostgreSQL) and MemoryWorkspaceRepository
 * (temporary runtime adapter when PG_* env vars are not yet configured).
 */

import type {
  ApiProviderConfigDTO,
  ConversationDTO,
  ConversationDetailDTO,
  MessageDTO,
  StorageMode,
  SystemLogDTO,
  SystemLogLevel,
  UserAccountDTO,
  UserProfileDTO,
  UserRole,
  UserSettingsDTO,
} from '../../shared/types.ts';
import type { UpdateProfileInput, UpdateSettingsInput } from '../../shared/validation.ts';

export interface StoredUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  isActive: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  profile: UserProfileDTO;
}

export interface StoredSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  refreshTokenHash: string | null;
  refreshExpiresAt: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface CreateLogInput {
  level: SystemLogLevel;
  category: string;
  message: string;
  requestId?: string | null;
  userId?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface RepositoryHealthStatus {
  connected: boolean;
  schemaReady?: boolean;
  latencyMs?: number;
  serverVersion?: string;
  tableCount?: number;
  expectedTableCount?: number;
  missingTables?: string[];
  appliedMigrations?: string[];
  pendingMigrations?: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface WorkspaceRepository {
  readonly mode: StorageMode;

  checkHealth(): Promise<RepositoryHealthStatus>;

  // Auth & Users
  hasOwner(): Promise<boolean>;
  findUserByEmail(email: string): Promise<StoredUserRecord | null>;
  findUserById(userId: string): Promise<UserAccountDTO | null>;
  listUsers(): Promise<UserAccountDTO[]>;
  createUser(params: {
    email: string;
    passwordHash: string;
    displayName: string;
    role: UserRole;
  }): Promise<UserAccountDTO>;
  updateLastLogin(userId: string): Promise<void>;
  updateUserRole(userId: string, role: Exclude<UserRole, 'OWNER'>): Promise<UserAccountDTO | null>;
  updateProfile(userId: string, patch: UpdateProfileInput): Promise<UserProfileDTO | null>;
  updatePasswordHash(userId: string, passwordHash: string): Promise<void>;

  // Sessions & Refresh Rotation
  createSession(params: {
    userId: string;
    tokenHash: string;
    expiresAt: string;
    refreshTokenHash?: string | null;
    refreshExpiresAt?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<StoredSessionRecord>;
  findActiveSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: StoredSessionRecord; user: UserAccountDTO } | null>;
  rotateSessionTokens(params: {
    currentRefreshTokenHash: string;
    newTokenHash: string;
    newExpiresAt: string;
    newRefreshTokenHash: string;
    newRefreshExpiresAt: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ session: StoredSessionRecord; user: UserAccountDTO } | null>;
  revokeSessionByTokenHash(tokenHash: string): Promise<void>;
  revokeSessionByRefreshTokenHash(refreshTokenHash: string): Promise<void>;
  revokeAllUserSessions(userId: string): Promise<void>;

  // Password Reset Tokens
  createPasswordResetToken(params: {
    userId: string;
    tokenHash: string;
    expiresAt: string;
  }): Promise<void>;
  consumePasswordResetToken(tokenHash: string): Promise<{ userId: string } | null>;

  // Conversations & Messages (STRICTLY scoped by userId)
  listConversations(userId: string, searchQuery?: string): Promise<ConversationDTO[]>;
  getConversationById(userId: string, id: string): Promise<ConversationDetailDTO | null>;
  createConversation(userId: string, title?: string): Promise<ConversationDetailDTO>;
  renameConversation(userId: string, id: string, title: string): Promise<ConversationDTO | null>;
  deleteConversation(userId: string, id: string): Promise<boolean>;
  clearAllConversations(userId: string): Promise<void>;
  appendUserMessage(
    userId: string,
    conversationId: string,
    content: string,
  ): Promise<{ conversation: ConversationDTO; message: MessageDTO } | null>;

  // User Settings (STRICTLY scoped by userId)
  getSettings(userId: string): Promise<UserSettingsDTO>;
  updateSettings(userId: string, patch: UpdateSettingsInput): Promise<UserSettingsDTO>;

  // Hybrid Multi-AI Provider Registry
  listApiProviders(env?: NodeJS.ProcessEnv): Promise<ApiProviderConfigDTO[]>;

  // System & Security Logs
  writeLog(entry: CreateLogInput): Promise<void>;
  listLogs(limit?: number): Promise<SystemLogDTO[]>;
}
