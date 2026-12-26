/**
 * Structured backend logger persisting audit/security events to system_logs.
 * Never logs passwords, session tokens, reset tokens, or API keys.
 */

import type { WorkspaceRepository } from '../database/repositories/contracts.ts';
import type { CreateLogInput } from '../database/repositories/contracts.ts';

export class SystemLogger {
  constructor(private readonly repository: WorkspaceRepository) {}

  async log(entry: CreateLogInput): Promise<void> {
    try {
      await this.repository.writeLog(entry);
    } catch (error) {
      console.error('[XQELON Log Error]', error instanceof Error ? error.message : String(error));
    }

    if (entry.level === 'error' || entry.level === 'security' || process.env.NODE_ENV !== 'test') {
      console.log(
        `[XQELON:${entry.level.toUpperCase()}] [${entry.category}] ${entry.message}`,
        entry.requestId ? `(req:${entry.requestId})` : '',
      );
    }
  }
}
