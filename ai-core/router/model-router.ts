/**
 * AI Model Router foundation.
 * Stage 1 registers structural routing rules without simulating model inference.
 */

import type { AIProviderAdapter, ModelDescriptor, ProviderRequest, ProviderResponse } from '../providers/contracts.ts';
import type { ExecutionPlan } from '../orchestration/contracts.ts';

export class CoreNotConnectedError extends Error {
  readonly code = 'AI_CORE_NOT_CONNECTED';
  readonly statusCode = 501;

  constructor(message = 'Интеллектуальное ядро XQELON AI ещё не подключено на этапе 1 (Foundation).') {
    super(message);
    this.name = 'CoreNotConnectedError';
  }
}

export class AIModelRouter {
  private adapters = new Map<string, AIProviderAdapter>();

  registerAdapter(adapter: AIProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  listRegisteredAdapters(): string[] {
    return Array.from(this.adapters.keys());
  }

  listRegisteredModels(): ModelDescriptor[] {
    const models: ModelDescriptor[] = [];
    for (const adapter of this.adapters.values()) {
      models.push(...adapter.listModels());
    }
    return models;
  }

  /**
   * Dispatch entrypoint reserved for Stage 2 when real providers are explicitly enabled.
   * Deliberately throws instead of returning mock AI completions.
   */
  async dispatch(_plan: ExecutionPlan, _request: ProviderRequest): Promise<ProviderResponse> {
    throw new CoreNotConnectedError();
  }
}
