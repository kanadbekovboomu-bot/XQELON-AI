/**
 * OpenAI official adapter contract (OpenAI Responses API).
 * Stage 4 operates in mock-only mode — zero live/paid calls are executed.
 */

import { BaseMockOfficialAdapter, type ExtendedModelDescriptor } from './base-mock-adapter.ts';

export class OpenAIAdapter extends BaseMockOfficialAdapter {
  readonly id = 'openai';
  readonly name = 'OpenAI Responses API';
  readonly officialApiType = 'Official SDK / Responses API';
  readonly envKeyName = 'OPENAI_API_KEY';
  readonly isPaid = true;

  protected readonly catalog: ReadonlyArray<ExtendedModelDescriptor> = [
    {
      id: 'openai-responses-general',
      providerId: 'openai',
      displayName: 'OpenAI Responses Model (адаптер)',
      description: 'Официальный контракт OpenAI Responses API для текста, кода, анализа и изображений (mock-режим).',
      capabilities: ['chat', 'reasoning', 'code', 'vision', 'tools'],
      extendedCapabilities: ['text', 'coding', 'analysis', 'documents', 'images', 'multimodal'],
      capabilitiesVerified: false,
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.0025,
      outputCostPer1kUsd: 0.01,
    },
  ];
}
