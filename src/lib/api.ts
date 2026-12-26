import { API_BASE_PATH } from '../../shared/constants.ts';
import type {
  ApiErrorPayload,
  ApiProviderConfigDTO,
  ApiSuccessPayload,
  ArchitectureOverviewDTO,
  AuthSessionDTO,
  BootstrapStatusDTO,
  ConversationDTO,
  ConversationDetailDTO,
  HealthResponseDTO,
  MessageDTO,
  SystemLogDTO,
  UserAccountDTO,
  UserProfileDTO,
  UserSettingsDTO,
} from '../../shared/types.ts';
import type { UpdateProfileInput, UpdateSettingsInput } from '../../shared/validation.ts';
import type {
  AICorePlanDTO,
  AICoreTaskDetailDTO,
  AICoreTaskResultDTO,
  AICoreTaskStatusDTO,
  AICoreTaskSummaryDTO,
} from '../../shared/ai-core-types.ts';
import type {
  ModelCapability,
  ModelRouterOverviewDTO,
  ProviderConfigDTO,
  RoutingAuditEntryDTO,
  RoutingPolicyDTO,
  SimulatedRouteResponseDTO,
  UsageSummaryDTO,
} from '../../shared/model-router-types.ts';
import type {
  MultiAIConflictStatus,
  MultiAIRunDetailDTO,
  MultiAIRunSummaryDTO,
} from '../../shared/multi-ai-types.ts';
import type {
  MemoryCategory,
  MemoryConsolidationReportDTO,
  MemoryContradictionDTO,
  MemoryEntryDTO,
  MemoryEntryDetailDTO,
  MemoryProjectDTO,
  MemoryScope,
  MemorySearchResponseDTO,
  MemoryUserSettingsDTO,
  ShortTermContextDTO,
} from '../../shared/memory-types.ts';

const CSRF_COOKIE_NAME = 'xqelon_csrf';
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let onUnauthorizedCallback: (() => void) | null = null;
let inFlightRefresh: Promise<AuthSessionDTO | null> | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

function readBrowserCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const pairs = document.cookie.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawValue = pair.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, string>;

  constructor(status: number, code: string, message: string, details?: Record<string, string>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function buildRequestHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? 'GET').toUpperCase();

  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (STATE_CHANGING_METHODS.has(method)) {
    headers.set('X-Requested-With', 'XQELON-AI');
    const csrfToken = readBrowserCookie(CSRF_COOKIE_NAME);
    if (csrfToken) {
      headers.set('X-CSRF-Token', csrfToken);
    }
  }

  return headers;
}

/**
 * Deduplicated silent session refresh using the HttpOnly refresh cookie (`xqelon_rid`).
 * Never stores tokens in localStorage, sessionStorage, or JavaScript variables.
 */
export async function refreshSession(): Promise<AuthSessionDTO | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async () => {
    try {
      const response = await fetch(`${API_BASE_PATH}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: buildRequestHeaders({ method: 'POST' }),
      });

      if (!response.ok) {
        return null;
      }

      const payload = (await response.json()) as ApiSuccessPayload<AuthSessionDTO>;
      return payload?.data ?? null;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
  options: { skipAuthRefresh?: boolean; isRetry?: boolean; silentUnauthorized?: boolean } = {},
): Promise<T> {
  const headers = buildRequestHeaders(init);

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Не удалось связаться с сервером XQELON AI. Проверьте, что backend запущен.',
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errPayload = payload as ApiErrorPayload | null;
    const errorCode = errPayload?.error?.code ?? 'HTTP_ERROR';
    const isAuthFailure =
      response.status === 401 && (errorCode === 'SESSION_INVALID' || errorCode === 'UNAUTHORIZED');

    if (isAuthFailure && !options.skipAuthRefresh && !options.isRetry) {
      const refreshed = await refreshSession();
      if (refreshed) {
        return requestJson<T>(url, init, { ...options, isRetry: true });
      }
    }

    if (isAuthFailure && !options.skipAuthRefresh && !options.silentUnauthorized) {
      onUnauthorizedCallback?.();
    }

    throw new ApiClientError(
      response.status,
      errorCode,
      errPayload?.error?.message ?? `Ошибка сервера (${response.status}).`,
      errPayload?.error?.details,
    );
  }

  return payload as T;
}

export async function fetchHealth(): Promise<HealthResponseDTO> {
  return requestJson<HealthResponseDTO>('/api/health', undefined, { skipAuthRefresh: true });
}

// --- Auth ---
export async function fetchBootstrapStatus(): Promise<BootstrapStatusDTO> {
  const res = await requestJson<ApiSuccessPayload<BootstrapStatusDTO>>(
    `${API_BASE_PATH}/auth/bootstrap-status`,
    undefined,
    { skipAuthRefresh: true },
  );
  return res.data;
}

export async function fetchCurrentUser(): Promise<UserAccountDTO | null> {
  try {
    const res = await requestJson<ApiSuccessPayload<UserAccountDTO>>(
      `${API_BASE_PATH}/auth/me`,
      undefined,
      { silentUnauthorized: true },
    );
    return res.data;
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function bootstrapOwner(params: {
  email: string;
  password: string;
  displayName: string;
  setupKey?: string;
}): Promise<AuthSessionDTO> {
  const res = await requestJson<ApiSuccessPayload<AuthSessionDTO>>(
    `${API_BASE_PATH}/auth/bootstrap-owner`,
    { method: 'POST', body: JSON.stringify(params) },
    { skipAuthRefresh: true },
  );
  return res.data;
}

export async function registerAccount(params: {
  email: string;
  password: string;
  displayName: string;
}): Promise<AuthSessionDTO> {
  const res = await requestJson<ApiSuccessPayload<AuthSessionDTO>>(
    `${API_BASE_PATH}/auth/register`,
    { method: 'POST', body: JSON.stringify(params) },
    { skipAuthRefresh: true },
  );
  return res.data;
}

export async function loginAccount(params: {
  email: string;
  password: string;
}): Promise<AuthSessionDTO> {
  const res = await requestJson<ApiSuccessPayload<AuthSessionDTO>>(
    `${API_BASE_PATH}/auth/login`,
    { method: 'POST', body: JSON.stringify(params) },
    { skipAuthRefresh: true },
  );
  return res.data;
}

export async function logoutAccount(): Promise<void> {
  await requestJson<ApiSuccessPayload<{ loggedOut: boolean }>>(
    `${API_BASE_PATH}/auth/logout`,
    { method: 'POST' },
    { skipAuthRefresh: true, silentUnauthorized: true },
  );
}

export async function requestPasswordReset(email: string): Promise<{
  accepted: boolean;
  emailDeliveryConfigured: boolean;
  message: string;
}> {
  const res = await requestJson<
    ApiSuccessPayload<{ accepted: boolean; emailDeliveryConfigured: boolean; message: string }>
  >(
    `${API_BASE_PATH}/auth/forgot-password`,
    { method: 'POST', body: JSON.stringify({ email }) },
    { skipAuthRefresh: true },
  );
  return res.data;
}

export async function confirmPasswordReset(params: {
  token: string;
  newPassword: string;
}): Promise<void> {
  await requestJson<ApiSuccessPayload<{ reset: boolean }>>(
    `${API_BASE_PATH}/auth/reset-password`,
    { method: 'POST', body: JSON.stringify(params) },
    { skipAuthRefresh: true },
  );
}

// --- Profile ---
export async function updateUserProfile(patch: UpdateProfileInput): Promise<UserProfileDTO> {
  const res = await requestJson<ApiSuccessPayload<UserProfileDTO>>(`${API_BASE_PATH}/profile`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return res.data;
}

// --- Admin / Owner ---
export async function fetchAdminUsers(): Promise<UserAccountDTO[]> {
  const res = await requestJson<ApiSuccessPayload<UserAccountDTO[]>>(
    `${API_BASE_PATH}/admin/users`,
  );
  return res.data;
}

export async function updateAdminUserRole(
  userId: string,
  role: 'USER' | 'ADMIN',
): Promise<UserAccountDTO> {
  const res = await requestJson<ApiSuccessPayload<UserAccountDTO>>(
    `${API_BASE_PATH}/admin/users/${encodeURIComponent(userId)}/role`,
    { method: 'PATCH', body: JSON.stringify({ role }) },
  );
  return res.data;
}

export async function fetchSystemLogs(limit = 50): Promise<SystemLogDTO[]> {
  const res = await requestJson<ApiSuccessPayload<SystemLogDTO[]>>(
    `${API_BASE_PATH}/admin/logs?limit=${limit}`,
  );
  return res.data;
}

export async function fetchAdminProviders(): Promise<ApiProviderConfigDTO[]> {
  const res = await requestJson<ApiSuccessPayload<ApiProviderConfigDTO[]>>(
    `${API_BASE_PATH}/admin/providers`,
  );
  return res.data;
}

// --- Conversations & Messages ---
export async function fetchConversations(query?: string): Promise<ConversationDTO[]> {
  const suffix = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  const res = await requestJson<ApiSuccessPayload<ConversationDTO[]>>(
    `${API_BASE_PATH}/conversations${suffix}`,
  );
  return res.data;
}

export async function fetchConversation(id: string): Promise<ConversationDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<ConversationDetailDTO>>(
    `${API_BASE_PATH}/conversations/${encodeURIComponent(id)}`,
  );
  return res.data;
}

export async function createConversation(title?: string): Promise<ConversationDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<ConversationDetailDTO>>(
    `${API_BASE_PATH}/conversations`,
    {
      method: 'POST',
      body: JSON.stringify(title ? { title } : {}),
    },
  );
  return res.data;
}

export async function renameConversation(id: string, title: string): Promise<ConversationDTO> {
  const res = await requestJson<ApiSuccessPayload<ConversationDTO>>(
    `${API_BASE_PATH}/conversations/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    },
  );
  return res.data;
}

export async function deleteConversation(id: string): Promise<void> {
  await requestJson<ApiSuccessPayload<{ id: string; deleted: boolean }>>(
    `${API_BASE_PATH}/conversations/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export async function clearAllConversations(): Promise<void> {
  await requestJson<ApiSuccessPayload<{ cleared: boolean }>>(`${API_BASE_PATH}/conversations`, {
    method: 'DELETE',
  });
}

export async function postUserMessage(
  conversationId: string,
  content: string,
): Promise<{
  conversation: ConversationDTO;
  message: MessageDTO;
  note: string;
}> {
  const res = await requestJson<
    ApiSuccessPayload<{ conversation: ConversationDTO; message: MessageDTO }>
  >(`${API_BASE_PATH}/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
  return {
    ...res.data,
    note:
      typeof res.meta?.note === 'string'
        ? res.meta.note
        : 'Сообщение сохранено. Подключение ИИ-моделей запланировано на этап 4.',
  };
}

// --- Settings ---
export async function fetchSettings(): Promise<UserSettingsDTO> {
  const res = await requestJson<ApiSuccessPayload<UserSettingsDTO>>(`${API_BASE_PATH}/settings`);
  return res.data;
}

export async function updateSettings(patch: UpdateSettingsInput): Promise<UserSettingsDTO> {
  const res = await requestJson<ApiSuccessPayload<UserSettingsDTO>>(`${API_BASE_PATH}/settings`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return res.data;
}

// --- Architecture ---
export async function fetchArchitectureOverview(): Promise<ArchitectureOverviewDTO> {
  const res = await requestJson<ApiSuccessPayload<ArchitectureOverviewDTO>>(
    `${API_BASE_PATH}/architecture/ai-core`,
    undefined,
    { skipAuthRefresh: true },
  );
  return res.data;
}

// --- Stage 3: Own AI Core Tasks ---
export async function fetchAICoreTasks(options?: { scopeAll?: boolean }): Promise<AICoreTaskSummaryDTO[]> {
  const suffix = options?.scopeAll ? '?scope=all' : '';
  const res = await requestJson<ApiSuccessPayload<AICoreTaskSummaryDTO[]>>(
    `${API_BASE_PATH}/ai-core/tasks${suffix}`,
  );
  return res.data;
}

export async function createAICoreTask(params: {
  prompt: string;
  title?: string;
  conversationId?: string;
  executeImmediately?: boolean;
}): Promise<AICoreTaskDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<AICoreTaskDetailDTO>>(
    `${API_BASE_PATH}/ai-core/tasks`,
    { method: 'POST', body: JSON.stringify(params) },
  );
  return res.data;
}

export async function fetchAICoreTaskDetail(taskId: string): Promise<AICoreTaskDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<AICoreTaskDetailDTO>>(
    `${API_BASE_PATH}/ai-core/tasks/${encodeURIComponent(taskId)}`,
  );
  return res.data;
}

export async function fetchAICoreTaskPlan(taskId: string): Promise<AICorePlanDTO | null> {
  const res = await requestJson<ApiSuccessPayload<AICorePlanDTO | null>>(
    `${API_BASE_PATH}/ai-core/tasks/${encodeURIComponent(taskId)}/plan`,
  );
  return res.data;
}

export async function fetchAICoreTaskStatus(taskId: string): Promise<AICoreTaskStatusDTO> {
  const res = await requestJson<ApiSuccessPayload<AICoreTaskStatusDTO>>(
    `${API_BASE_PATH}/ai-core/tasks/${encodeURIComponent(taskId)}/status`,
  );
  return res.data;
}

export async function fetchAICoreTaskResult(taskId: string): Promise<{
  taskId: string;
  status: string;
  result: AICoreTaskResultDTO | null;
  errorMessage: string | null;
}> {
  const res = await requestJson<
    ApiSuccessPayload<{
      taskId: string;
      status: string;
      result: AICoreTaskResultDTO | null;
      errorMessage: string | null;
    }>
  >(`${API_BASE_PATH}/ai-core/tasks/${encodeURIComponent(taskId)}/result`);
  return res.data;
}

export async function cancelAICoreTask(taskId: string): Promise<AICoreTaskDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<AICoreTaskDetailDTO>>(
    `${API_BASE_PATH}/ai-core/tasks/${encodeURIComponent(taskId)}/cancel`,
    { method: 'POST' },
  );
  return res.data;
}

export async function decideAICoreApproval(params: {
  taskId: string;
  approvalId: string;
  decision: 'approve' | 'reject';
  note?: string;
}): Promise<AICoreTaskDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<AICoreTaskDetailDTO>>(
    `${API_BASE_PATH}/ai-core/tasks/${encodeURIComponent(params.taskId)}/approvals/${encodeURIComponent(params.approvalId)}/decision`,
    {
      method: 'POST',
      body: JSON.stringify({ decision: params.decision, note: params.note }),
    },
  );
  return res.data;
}

// --- Stage 4: AI Model Router ---
export async function fetchModelRouterOverview(): Promise<ModelRouterOverviewDTO> {
  const res = await requestJson<ApiSuccessPayload<ModelRouterOverviewDTO>>(
    `${API_BASE_PATH}/models/overview`,
  );
  return res.data;
}

export async function fetchModelRouterPolicy(): Promise<RoutingPolicyDTO> {
  const res = await requestJson<ApiSuccessPayload<RoutingPolicyDTO>>(
    `${API_BASE_PATH}/models/policy`,
  );
  return res.data;
}

export async function updateModelRouterPolicy(
  patch: Partial<
    Pick<
      RoutingPolicyDTO,
      | 'preferredProviderId'
      | 'preferredModelId'
      | 'fallbackModelIds'
      | 'allowPaidCalls'
      | 'allowMockMode'
      | 'allowUnsafeRetry'
      | 'maxRequestsPerHour'
      | 'maxRequestsPerDay'
      | 'maxCostUsdPerDay'
      | 'maxCostUsdPerMonth'
      | 'timeoutMs'
      | 'maxFallbacks'
    >
  >,
): Promise<RoutingPolicyDTO> {
  const res = await requestJson<ApiSuccessPayload<RoutingPolicyDTO>>(
    `${API_BASE_PATH}/models/policy`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.data;
}

export async function updateModelProviderConfig(
  providerId: string,
  patch: Partial<
    Pick<
      ProviderConfigDTO,
      'enabled' | 'allowPaidCalls' | 'priority' | 'maxRequestsPerDay' | 'maxCostUsdPerDay' | 'timeoutMs' | 'notes'
    >
  >,
): Promise<ProviderConfigDTO> {
  const res = await requestJson<ApiSuccessPayload<ProviderConfigDTO>>(
    `${API_BASE_PATH}/models/providers/${encodeURIComponent(providerId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.data;
}

export async function fetchModelRouterUsage(options?: {
  scopeAll?: boolean;
}): Promise<UsageSummaryDTO> {
  const suffix = options?.scopeAll ? '?scope=all' : '';
  const res = await requestJson<ApiSuccessPayload<UsageSummaryDTO>>(
    `${API_BASE_PATH}/models/usage${suffix}`,
  );
  return res.data;
}

export async function fetchModelRouterAudit(options?: {
  scopeAll?: boolean;
  limit?: number;
}): Promise<RoutingAuditEntryDTO[]> {
  const params = new URLSearchParams();
  if (options?.scopeAll) params.set('scope', 'all');
  if (options?.limit) params.set('limit', String(options.limit));
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const res = await requestJson<ApiSuccessPayload<RoutingAuditEntryDTO[]>>(
    `${API_BASE_PATH}/models/audit${suffix}`,
  );
  return res.data;
}

export async function simulateModelRoute(params: {
  prompt: string;
  requiredCapabilities: ModelCapability[];
  complexity: 'simple' | 'moderate' | 'complex' | 'critical';
  isSafeToRetry: boolean;
  preferredModelId?: string | null;
  simulateFailureOnModelId?: string | null;
  simulateFailureMode?: 'ok' | 'timeout' | 'error' | 'unavailable' | 'rate_limit';
  live?: boolean;
}): Promise<SimulatedRouteResponseDTO> {
  const res = await requestJson<ApiSuccessPayload<SimulatedRouteResponseDTO>>(
    `${API_BASE_PATH}/models/simulate-route`,
    { method: 'POST', body: JSON.stringify(params) },
  );
  return res.data;
}

// --- Stage 5: Multi-AI System ---
export async function fetchMultiAIRuns(options?: {
  scopeAll?: boolean;
  limit?: number;
}): Promise<MultiAIRunSummaryDTO[]> {
  const params = new URLSearchParams();
  if (options?.scopeAll) params.set('scope', 'all');
  if (options?.limit) params.set('limit', String(options.limit));
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const res = await requestJson<ApiSuccessPayload<MultiAIRunSummaryDTO[]>>(
    `${API_BASE_PATH}/multi-ai/runs${suffix}`,
  );
  return res.data;
}

export async function createMultiAIRun(params: {
  prompt: string;
  title?: string;
  sourceAiTaskId?: string | null;
  maxConcurrency?: number;
  timeoutMs?: number;
  maxRetries?: number;
  requiredCapabilities?: ModelCapability[];
  preferredModels?: string[];
  includeDemoContradiction?: boolean;
  simulateFailureOnModelId?: string | null;
  simulateFailureMode?: 'unavailable' | 'timeout' | 'error' | 'rate_limit';
}): Promise<MultiAIRunDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MultiAIRunDetailDTO>>(
    `${API_BASE_PATH}/multi-ai/runs`,
    { method: 'POST', body: JSON.stringify(params) },
  );
  return res.data;
}

export async function fetchMultiAIRunDetail(runId: string): Promise<MultiAIRunDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MultiAIRunDetailDTO>>(
    `${API_BASE_PATH}/multi-ai/runs/${encodeURIComponent(runId)}`,
  );
  return res.data;
}

export async function cancelMultiAIRun(runId: string): Promise<MultiAIRunDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MultiAIRunDetailDTO>>(
    `${API_BASE_PATH}/multi-ai/runs/${encodeURIComponent(runId)}/cancel`,
    { method: 'POST' },
  );
  return res.data;
}

export async function resolveMultiAIConflict(params: {
  runId: string;
  conflictId: string;
  status: MultiAIConflictStatus;
  note: string;
}): Promise<MultiAIRunDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MultiAIRunDetailDTO>>(
    `${API_BASE_PATH}/multi-ai/runs/${encodeURIComponent(params.runId)}/conflicts/${encodeURIComponent(params.conflictId)}/resolve`,
    {
      method: 'POST',
      body: JSON.stringify({ status: params.status, note: params.note }),
    },
  );
  return res.data;
}

// --- Stage 6: Memory System ---
export async function fetchMemorySettings(): Promise<MemoryUserSettingsDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryUserSettingsDTO>>(
    `${API_BASE_PATH}/memory/settings`,
  );
  return res.data;
}

export async function updateMemorySettings(
  patch: Partial<{
    memoryEnabled: boolean;
    shortTermEnabled: boolean;
    longTermEnabled: boolean;
    projectMemoryEnabled: boolean;
    allowSensitiveMemory: boolean;
    grantConsent: boolean;
    enabledCategories: MemoryCategory[];
    defaultTtlHours: number;
  }>,
): Promise<MemoryUserSettingsDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryUserSettingsDTO>>(
    `${API_BASE_PATH}/memory/settings`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.data;
}

export async function fetchMemoryEntries(params?: {
  scope?: MemoryScope;
  category?: MemoryCategory;
  projectId?: string;
  includeExpired?: boolean;
  limit?: number;
}): Promise<MemoryEntryDTO[]> {
  const qs = new URLSearchParams();
  if (params?.scope) qs.set('scope', params.scope);
  if (params?.category) qs.set('category', params.category);
  if (params?.projectId) qs.set('projectId', params.projectId);
  if (params?.includeExpired) qs.set('includeExpired', 'true');
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await requestJson<ApiSuccessPayload<MemoryEntryDTO[]>>(
    `${API_BASE_PATH}/memory/entries${suffix}`,
  );
  return res.data;
}

export async function fetchMemoryEntryDetail(id: string): Promise<MemoryEntryDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryEntryDetailDTO>>(
    `${API_BASE_PATH}/memory/entries/${encodeURIComponent(id)}`,
  );
  return res.data;
}

export async function createMemoryEntry(params: {
  scope: MemoryScope;
  category: MemoryCategory;
  memoryKey: string;
  content: string;
  projectId?: string | null;
  confidence?: number;
  expiresAt?: string | null;
  explicitSensitiveConsent?: boolean;
}): Promise<MemoryEntryDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryEntryDetailDTO>>(
    `${API_BASE_PATH}/memory/entries`,
    { method: 'POST', body: JSON.stringify(params) },
  );
  return res.data;
}

export async function updateMemoryEntry(
  id: string,
  patch: Partial<{
    memoryKey: string;
    content: string;
    scope: MemoryScope;
    category: MemoryCategory;
    confidence: number;
    expiresAt: string | null;
    confirm: boolean;
    explicitSensitiveConsent: boolean;
    reason: string;
  }>,
): Promise<MemoryEntryDetailDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryEntryDetailDTO>>(
    `${API_BASE_PATH}/memory/entries/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.data;
}

export async function deleteMemoryEntry(id: string): Promise<void> {
  await requestJson<ApiSuccessPayload<{ id: string; deleted: boolean }>>(
    `${API_BASE_PATH}/memory/entries/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export async function searchMemory(params: {
  queryText: string;
  scopes?: MemoryScope[];
  categories?: MemoryCategory[];
  projectId?: string | null;
  includeExpired?: boolean;
  limit?: number;
}): Promise<MemorySearchResponseDTO> {
  const res = await requestJson<ApiSuccessPayload<MemorySearchResponseDTO>>(
    `${API_BASE_PATH}/memory/search`,
    { method: 'POST', body: JSON.stringify(params) },
  );
  return res.data;
}

export async function fetchShortTermMemoryContext(
  conversationId: string,
): Promise<ShortTermContextDTO> {
  const res = await requestJson<ApiSuccessPayload<ShortTermContextDTO>>(
    `${API_BASE_PATH}/memory/short-term/${encodeURIComponent(conversationId)}`,
  );
  return res.data;
}

export async function fetchMemoryProjects(): Promise<MemoryProjectDTO[]> {
  const res = await requestJson<ApiSuccessPayload<MemoryProjectDTO[]>>(
    `${API_BASE_PATH}/memory/projects`,
  );
  return res.data;
}

export async function createMemoryProject(params: {
  name: string;
  goals?: string;
  techStack?: string[];
  architectureDecisions?: string[];
  currentStage?: string;
  completedTasks?: string[];
  remainingTasks?: string[];
  constraints?: string[];
}): Promise<MemoryProjectDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryProjectDTO>>(
    `${API_BASE_PATH}/memory/projects`,
    { method: 'POST', body: JSON.stringify(params) },
  );
  return res.data;
}

export async function updateMemoryProject(
  id: string,
  patch: Partial<{
    name: string;
    goals: string;
    techStack: string[];
    architectureDecisions: string[];
    currentStage: string;
    completedTasks: string[];
    remainingTasks: string[];
    constraints: string[];
    summary: string;
  }>,
): Promise<MemoryProjectDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryProjectDTO>>(
    `${API_BASE_PATH}/memory/projects/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return res.data;
}

export async function deleteMemoryProject(id: string): Promise<void> {
  await requestJson<ApiSuccessPayload<{ deleted: boolean }>>(
    `${API_BASE_PATH}/memory/projects/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export async function clearProjectMemories(id: string): Promise<number> {
  const res = await requestJson<ApiSuccessPayload<{ deletedEntries: number }>>(
    `${API_BASE_PATH}/memory/projects/${encodeURIComponent(id)}/memories`,
    { method: 'DELETE' },
  );
  return res.data.deletedEntries;
}

export async function fetchMemoryContradictions(): Promise<MemoryContradictionDTO[]> {
  const res = await requestJson<ApiSuccessPayload<MemoryContradictionDTO[]>>(
    `${API_BASE_PATH}/memory/contradictions`,
  );
  return res.data;
}

export async function resolveMemoryContradiction(params: {
  id: string;
  resolution: 'keep_a' | 'keep_b' | 'keep_both' | 'dismiss';
  note: string;
}): Promise<MemoryContradictionDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryContradictionDTO>>(
    `${API_BASE_PATH}/memory/contradictions/${encodeURIComponent(params.id)}/resolve`,
    {
      method: 'POST',
      body: JSON.stringify({ resolution: params.resolution, note: params.note }),
    },
  );
  return res.data;
}

export async function runMemoryConsolidation(): Promise<MemoryConsolidationReportDTO> {
  const res = await requestJson<ApiSuccessPayload<MemoryConsolidationReportDTO>>(
    `${API_BASE_PATH}/memory/consolidate`,
    { method: 'POST' },
  );
  return res.data;
}

export async function clearAllMemory(): Promise<{ deletedEntries: number; deletedProjects: number }> {
  const res = await requestJson<
    ApiSuccessPayload<{ deletedEntries: number; deletedProjects: number }>
  >(`${API_BASE_PATH}/memory/clear`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  });
  return res.data;
}


