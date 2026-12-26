/**
 * Shared API constants and application metadata used by both frontend and backend.
 */

export const APP_NAME = 'XQELON AI';
export const APP_STAGE = 6;
export const APP_STAGE_LABEL = 'Memory System';
export const API_VERSION = 'v1';
export const API_BASE_PATH = `/api/${API_VERSION}`;

export const LIMITS = {
  conversationTitleMax: 120,
  messageContentMax: 16_000,
  taskPromptMax: 8_000,
  taskTitleMax: 120,
  approvalNoteMax: 500,
  maxTasksPerList: 100,
  multiAiMaxConcurrency: 4,
  multiAiMaxRetries: 2,
  multiAiMaxTimeoutMs: 60_000,
  multiAiMaxParticipants: 4,
  memoryKeyMax: 120,
  memoryContentMax: 4_000,
  memoryProjectNameMax: 120,
  memoryProjectTextMax: 2_000,
  memoryMaxEntriesPerList: 200,
  memorySearchQueryMax: 300,
  displayNameMax: 80,
  emailMax: 254,
  passwordMin: 8,
  passwordMax: 128,
  bioMax: 500,
  maxMessagesPerList: 200,
  maxConversationsPerList: 200,
  maxLogsPerList: 100,
} as const;
