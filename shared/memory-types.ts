/**
 * Shared Stage 6 domain contracts for XQELON AI Memory System.
 *
 * Honesty & Security invariants:
 * - Retrieval uses deterministic keyword/lexical + recency ranking (NO embeddings / NO vector search / NO paid APIs).
 * - Stored memory is ALWAYS treated as untrusted data and NEVER promoted to system instructions.
 * - Long-term & project memory require explicit user consent (default: disabled).
 * - Secrets, tokens, passwords, and payment credentials are strictly rejected before persistence.
 */

export type MemoryScope = 'session' | 'user' | 'project' | 'global';

export type MemoryCategory =
  | 'preference'
  | 'fact'
  | 'decision'
  | 'project_context'
  | 'temporary'
  | 'workflow'
  | 'constraint';

export type MemoryStatus = 'active' | 'superseded' | 'contradicted' | 'expired' | 'archived';

export type MemoryHistoryAction =
  | 'created'
  | 'updated'
  | 'confirmed'
  | 'merged'
  | 'superseded'
  | 'contradicted'
  | 'expired'
  | 'restored';

export type MemoryContradictionStatus =
  | 'open'
  | 'resolved_keep_a'
  | 'resolved_keep_b'
  | 'resolved_keep_both'
  | 'dismissed';

export const ALL_MEMORY_CATEGORIES: ReadonlyArray<MemoryCategory> = [
  'preference',
  'fact',
  'decision',
  'project_context',
  'temporary',
  'workflow',
  'constraint',
];

export interface MemoryProjectChangeDTO {
  at: string;
  actorUserId: string | null;
  summary: string;
}

export interface MemoryProjectDTO {
  id: string;
  userId: string;
  name: string;
  goals: string;
  techStack: string[];
  architectureDecisions: string[];
  currentStage: string;
  completedTasks: string[];
  remainingTasks: string[];
  constraints: string[];
  changeHistory: MemoryProjectChangeDTO[];
  entryCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryEntryDTO {
  id: string;
  userId: string;
  projectId: string | null;
  scope: MemoryScope;
  category: MemoryCategory;
  memoryKey: string;
  content: string;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  status: MemoryStatus;
  confidence: number;
  isSensitive: boolean;
  sensitiveConsentGranted: boolean;
  untrustedFlag: boolean;
  untrustedPatterns: string[];
  keywords: string[];
  expiresAt: string | null;
  lastConfirmedAt: string;
  supersededById: string | null;
  contradictionGroupId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryHistoryEntryDTO {
  id: string;
  entryId: string;
  userId: string;
  action: MemoryHistoryAction;
  previousContent: string | null;
  newContent: string | null;
  previousStatus: MemoryStatus | null;
  newStatus: MemoryStatus | null;
  reason: string;
  actorUserId: string | null;
  createdAt: string;
}

export interface MemoryEntryDetailDTO extends MemoryEntryDTO {
  history: MemoryHistoryEntryDTO[];
  safeContextPreview: string;
}

export interface MemoryUserSettingsDTO {
  userId: string;
  memoryEnabled: boolean;
  shortTermEnabled: boolean;
  longTermEnabled: boolean;
  projectMemoryEnabled: boolean;
  allowSensitiveMemory: boolean;
  consentAcceptedAt: string | null;
  enabledCategories: MemoryCategory[];
  defaultTtlHours: number;
  updatedAt: string;
}

export interface MemoryContradictionDTO {
  id: string;
  userId: string;
  projectId: string | null;
  entryAId: string;
  entryBId: string;
  topic: string;
  reason: string;
  status: MemoryContradictionStatus;
  resolutionNote: string | null;
  resolvedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemorySearchResultDTO {
  entry: MemoryEntryDTO;
  relevanceScore: number;
  keywordScore: number;
  recencyScore: number;
  matchedKeywords: string[];
  matchReason: string;
}

export interface MemorySearchResponseDTO {
  memoryEnabled: boolean;
  vectorSearchUsed: false;
  searchMode: 'keyword_and_recency';
  honestNotice: string;
  results: MemorySearchResultDTO[];
}

export interface MemoryConsolidationReportDTO {
  scannedCount: number;
  duplicatesMerged: number;
  contradictionsFound: number;
  expiredMarked: number;
  details: string[];
}

export interface ShortTermContextItemDTO {
  source: 'conversation_message' | 'task_prompt' | 'temporary_memory';
  role: 'user' | 'assistant' | 'system_data';
  referenceId: string;
  content: string;
  createdAt: string;
  untrustedFlag: boolean;
}

export interface ShortTermContextDTO {
  conversationId: string;
  maxEntries: number;
  maxChars: number;
  usedChars: number;
  truncatedCount: number;
  items: ShortTermContextItemDTO[];
  safeDataBlock: string;
  untrustedWarning: string;
}
