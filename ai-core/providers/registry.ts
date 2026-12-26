/**
 * Registry of planned official AI provider integrations.
 * Only inspects presence (boolean) of server environment variable names — never exposes values.
 */

import type { AIProviderSummaryDTO } from '../../shared/types.ts';
import type { ProviderCatalogEntry } from './contracts.ts';

export const PLANNED_PROVIDER_CATALOG: ReadonlyArray<ProviderCatalogEntry> = [
  {
    id: 'google-gemini',
    name: 'Google Gemini API',
    officialApiType: '@google/genai',
    envKeyName: 'GEMINI_API_KEY',
    enabled: false,
  },
  {
    id: 'openai',
    name: 'OpenAI Responses API',
    officialApiType: 'REST / Official SDK',
    envKeyName: 'OPENAI_API_KEY',
    enabled: false,
  },
  {
    id: 'anthropic',
    name: 'Anthropic Messages API',
    officialApiType: 'REST / Official SDK',
    envKeyName: 'ANTHROPIC_API_KEY',
    enabled: false,
  },
  {
    id: 'custom-official-api',
    name: 'Другие официальные API',
    officialApiType: 'Model-Independent Adapter',
    envKeyName: 'CUSTOM_AI_API_KEY',
    enabled: false,
  },
];

export function isRealEnvKeyPresent(raw: string | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Ignore template placeholders from .env.example.
  if (trimmed.startsWith('MY_') && trimmed.endsWith('_KEY')) return false;
  return true;
}

export function listProviderSummaries(
  env: NodeJS.ProcessEnv = process.env,
): AIProviderSummaryDTO[] {
  return PLANNED_PROVIDER_CATALOG.map((entry) => {
    const configured = isRealEnvKeyPresent(env[entry.envKeyName]);
    return {
      id: entry.id,
      name: entry.name,
      officialApiType: entry.officialApiType,
      envKeyName: entry.envKeyName,
      configured,
      enabled: entry.enabled,
      status: configured ? 'planned' : 'awaiting_key',
    };
  });
}
