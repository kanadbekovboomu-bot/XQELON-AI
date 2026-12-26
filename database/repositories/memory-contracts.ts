/**
 * Repository contracts for Stage 6 Memory System.
 * Strictly user-scoped and parameterized across PostgreSQL and in-memory implementations.
 */

import type {
  MemoryCategory,
  MemoryContradictionDTO,
  MemoryContradictionStatus,
  MemoryEntryDTO,
  MemoryEntryDetailDTO,
  MemoryHistoryAction,
  MemoryProjectChangeDTO,
  MemoryProjectDTO,
  MemoryScope,
  MemoryStatus,
  MemoryUserSettingsDTO,
} from '../../shared/memory-types.ts';

export interface CreateMemoryEntryRecord {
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
  contentHash: string;
  expiresAt: string | null;
  actorUserId: string;
  historyReason: string;
}

export interface UpdateMemoryEntryRecord {
  memoryKey?: string;
  content?: string;
  scope?: MemoryScope;
  category?: MemoryCategory;
  projectId?: string | null;
  status?: MemoryStatus;
  confidence?: number;
  isSensitive?: boolean;
  sensitiveConsentGranted?: boolean;
  untrustedFlag?: boolean;
  untrustedPatterns?: string[];
  keywords?: string[];
  contentHash?: string;
  expiresAt?: string | null;
  lastConfirmedAt?: string;
  supersededById?: string | null;
  contradictionGroupId?: string | null;
  historyAction: MemoryHistoryAction;
  historyReason: string;
  actorUserId: string;
}

export interface CreateMemoryProjectRecord {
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
}

export interface UpdateMemoryProjectRecord {
  name?: string;
  goals?: string;
  techStack?: string[];
  architectureDecisions?: string[];
  currentStage?: string;
  completedTasks?: string[];
  remainingTasks?: string[];
  constraints?: string[];
  changeEntry?: MemoryProjectChangeDTO;
}

export interface ListMemoryEntriesFilter {
  userId: string;
  scope?: MemoryScope;
  category?: MemoryCategory;
  projectId?: string;
  status?: MemoryStatus;
  includeExpired?: boolean;
  limit?: number;
}

export interface MemoryRepository {
  getSettings(userId: string): Promise<MemoryUserSettingsDTO>;
  upsertSettings(
    userId: string,
    patch: Partial<
      Pick<
        MemoryUserSettingsDTO,
        | 'memoryEnabled'
        | 'shortTermEnabled'
        | 'longTermEnabled'
        | 'projectMemoryEnabled'
        | 'allowSensitiveMemory'
        | 'consentAcceptedAt'
        | 'enabledCategories'
        | 'defaultTtlHours'
      >
    >,
  ): Promise<MemoryUserSettingsDTO>;

  listEntries(filter: ListMemoryEntriesFilter): Promise<MemoryEntryDTO[]>;
  getEntryById(entryId: string): Promise<MemoryEntryDetailDTO | null>;
  createEntry(input: CreateMemoryEntryRecord): Promise<MemoryEntryDetailDTO>;
  updateEntry(entryId: string, userId: string, patch: UpdateMemoryEntryRecord): Promise<MemoryEntryDetailDTO | null>;
  deleteEntry(entryId: string, userId: string): Promise<boolean>;
  clearUserMemory(userId: string): Promise<{ deletedEntries: number; deletedProjects: number }>;

  listProjects(userId: string): Promise<MemoryProjectDTO[]>;
  getProjectById(projectId: string): Promise<MemoryProjectDTO | null>;
  createProject(input: CreateMemoryProjectRecord): Promise<MemoryProjectDTO>;
  updateProject(projectId: string, userId: string, patch: UpdateMemoryProjectRecord): Promise<MemoryProjectDTO | null>;
  deleteProject(projectId: string, userId: string): Promise<{ deleted: boolean; deletedEntries: number }>;
  deleteProjectMemories(projectId: string, userId: string): Promise<number>;

  listContradictions(userId: string): Promise<MemoryContradictionDTO[]>;
  getContradictionById(id: string): Promise<MemoryContradictionDTO | null>;
  createContradiction(input: {
    userId: string;
    projectId: string | null;
    entryAId: string;
    entryBId: string;
    topic: string;
    reason: string;
  }): Promise<MemoryContradictionDTO>;
  resolveContradiction(
    id: string,
    userId: string,
    patch: { status: MemoryContradictionStatus; resolutionNote: string; resolvedByUserId: string },
  ): Promise<MemoryContradictionDTO | null>;
}
