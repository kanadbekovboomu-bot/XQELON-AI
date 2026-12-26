/**
 * Official external AI provider adapter contracts for XQELON AI.
 * Stage 1 defines interfaces only — no network or paid API calls are performed.
 */

export interface ModelDescriptor {
  id: string;
  providerId: string;
  displayName: string;
  capabilities: Array<'chat' | 'reasoning' | 'vision' | 'code' | 'tools'>;
  contextWindow: number;
  supportsStreaming: boolean;
}

export interface ProviderRequest {
  conversationId: string;
  modelId: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxTokens?: number;
  temperature?: number;
}

export interface ProviderResponse {
  providerId: string;
  modelId: string;
  content: string;
  latencyMs: number;
}

export interface AIProviderAdapter {
  readonly id: string;
  readonly name: string;
  readonly officialApiType: string;
  readonly envKeyName: string;
  isConfigured(env: NodeJS.ProcessEnv): boolean;
  listModels(): ModelDescriptor[];
  generate(request: ProviderRequest): Promise<ProviderResponse>;
}

export interface ProviderCatalogEntry {
  id: string;
  name: string;
  officialApiType: string;
  envKeyName: string;
  enabled: boolean;
}
