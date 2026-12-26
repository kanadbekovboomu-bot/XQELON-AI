/**
 * Memory System architectural contracts for XQELON AI (planned for Stage 3+).
 */

export type MemoryScope = 'session' | 'user' | 'project' | 'global';

export interface MemoryRecord {
  id: string;
  scope: MemoryScope;
  key: string;
  content: string;
  sourceConversationId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryQuery {
  scope: MemoryScope[];
  queryText: string;
  limit: number;
}

export interface MemoryStore {
  search(query: MemoryQuery): Promise<MemoryRecord[]>;
  save(entry: Omit<MemoryRecord, 'id' | 'createdAt' | 'updatedAt'>): Promise<MemoryRecord>;
  remove(id: string): Promise<boolean>;
}
