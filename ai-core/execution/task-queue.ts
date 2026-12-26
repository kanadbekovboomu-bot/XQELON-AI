/**
 * Task Queue Abstraction for XQELON AI Core (Stage 3).
 * Decouples task scheduling from concrete transport (in-memory now,
 * replaceable by PostgreSQL SKIP LOCKED or Redis workers in later stages).
 */

export interface QueuedTaskItem {
  taskId: string;
  userId: string;
  priority: number;
  enqueuedAt: string;
}

export interface TaskQueue {
  enqueue(item: QueuedTaskItem): Promise<void>;
  dequeue(): Promise<QueuedTaskItem | null>;
  cancel(taskId: string): Promise<boolean>;
  size(): Promise<number>;
  list(): Promise<QueuedTaskItem[]>;
}

export class InMemoryTaskQueue implements TaskQueue {
  private items: QueuedTaskItem[] = [];

  async enqueue(item: QueuedTaskItem): Promise<void> {
    if (this.items.some((existing) => existing.taskId === item.taskId)) return;
    this.items.push(item);
    this.items.sort((a, b) => b.priority - a.priority || a.enqueuedAt.localeCompare(b.enqueuedAt));
  }

  async dequeue(): Promise<QueuedTaskItem | null> {
    return this.items.shift() ?? null;
  }

  async cancel(taskId: string): Promise<boolean> {
    const idx = this.items.findIndex((item) => item.taskId === taskId);
    if (idx === -1) return false;
    this.items.splice(idx, 1);
    return true;
  }

  async size(): Promise<number> {
    return this.items.length;
  }

  async list(): Promise<QueuedTaskItem[]> {
    return [...this.items];
  }
}
