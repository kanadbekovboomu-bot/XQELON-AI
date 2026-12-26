/**
 * Shared domain types and API contracts for XQELON AI.
 * Strictly free of browser-only or Node-only imports.
 */

export type ThemePreference = 'light' | 'dark' | 'system';

export type MessageRole = 'user' | 'assistant' | 'system';

export type MessageDeliveryStatus = 'stored' | 'pending_core';

export type RoutingStrategy = 'single' | 'failover' | 'parallel';

export type UserRole = 'USER' | 'ADMIN' | 'OWNER';

export type StorageMode = 'postgresql' | 'memory_until_pg_configured';

export interface UserProfileDTO {
  userId: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  locale: 'ru' | 'en';
  updatedAt: string;
}

export interface UserAccountDTO {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  profile: UserProfileDTO;
}

export interface AuthSessionDTO {
  token?: string;
  refreshToken?: string;
  expiresAt: string;
  refreshExpiresAt?: string;
  user: UserAccountDTO;
}

export interface BootstrapStatusDTO {
  ownerExists: boolean;
  requiresSetupKey: boolean;
  setupKeyMissingInProduction?: boolean;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  userId: string;
  role: MessageRole;
  content: string;
  status: MessageDeliveryStatus;
  providerId: string | null;
  modelId: string | null;
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessagePreview: string | null;
}

export interface ConversationDetailDTO extends ConversationDTO {
  messages: MessageDTO[];
}

export interface UserSettingsDTO {
  userId: string;
  displayName: string;
  theme: ThemePreference;
  preferredLanguage: 'ru' | 'en';
  compactMode: boolean;
  defaultRoutingStrategy: RoutingStrategy;
  updatedAt: string;
}

export interface ApiProviderConfigDTO {
  id: string;
  name: string;
  providerKind: 'internal_core' | 'external_official_api';
  officialApiType: string;
  envKeyName: string | null;
  enabled: boolean;
  keyConfigured: boolean;
  priority: number;
  updatedAt: string;
}

export type SystemLogLevel = 'info' | 'warn' | 'error' | 'security';

export interface SystemLogDTO {
  id: string;
  level: SystemLogLevel;
  category: string;
  message: string;
  requestId: string | null;
  userId: string | null;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface HealthResponseDTO {
  status: 'ok' | 'degraded';
  service: string;
  stage: string;
  apiVersion: string;
  timestamp: string;
  uptimeSeconds: number;
  database: {
    engine: 'postgresql';
    source?: 'DATABASE_URL' | 'PG_VARS' | 'none';
    configured: boolean;
    connected: boolean;
    ssl?: boolean;
    mode: StorageMode;
    schemaReady?: boolean;
    latencyMs?: number;
    serverVersion?: string;
    tableCount?: number;
    expectedTableCount?: number;
    missingKeys?: string[];
    validationErrors?: string[];
    missingTables?: string[];
    pendingMigrations?: string[];
    errorCode?: string;
    errorMessage?: string;
  };
  auth: {
    enabled: boolean;
    ownerBootstrapped: boolean;
    passwordRecoveryMailerConfigured: boolean;
  };
  aiCore: {
    architecture: 'hybrid_multi_ai';
    ready: boolean;
    inferenceEnabled: boolean;
    registeredProviders: number;
    registeredModels: number;
    registeredExternalAdapters?: number;
    registeredAdapterModels?: number;
    catalogProvidersCount?: number;
    catalogModelsCount?: number;
    stageNote: string;
  };
}

export type ModuleReadiness = 'active' | 'configured' | 'planned';

export interface ArchitectureModuleDTO {
  id: string;
  name: string;
  layer: 'ai-core' | 'providers' | 'memory' | 'agents' | 'database' | 'security';
  status: ModuleReadiness;
  targetStage: number;
  summary: string;
  contractPath: string;
}

export interface AIProviderSummaryDTO {
  id: string;
  name: string;
  officialApiType: string;
  envKeyName: string;
  configured: boolean;
  enabled: boolean;
  status: 'planned' | 'awaiting_key';
}

export interface ArchitectureOverviewDTO {
  stage: number;
  stageName: string;
  architectureMode: 'hybrid_multi_ai';
  inferenceEnabled: boolean;
  modules: ArchitectureModuleDTO[];
  providers: AIProviderSummaryDTO[];
  routingStrategies: Array<{
    id: RoutingStrategy;
    label: string;
    description: string;
    status: ModuleReadiness;
  }>;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: Record<string, string>;
    requestId?: string;
  };
}

export interface ApiSuccessPayload<T> {
  data: T;
  meta?: Record<string, unknown>;
}
