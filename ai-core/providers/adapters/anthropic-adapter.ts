/**
 * Anthropic official adapter contract (Anthropic Messages API).
 * Stage 4 operates in mock-only mode — zero live/paid calls are executed.
 */

import { BaseMockOfficialAdapter, type ExtendedModelDescriptor } from './base-mock-adapter.ts';

export class AnthropicAdapter extends BaseMockOfficialAdapter {
  readonly id = 'anthropic';
  readonly name = 'Anthropic Messages API';
  readonly officialApiType = 'Official SDK / Messages API';
  readonly envKeyName = 'ANTHROPIC_API_KEY';
  readonly isPaid = true;

  protected readonly catalog: ReadonlyArray<ExtendedModelDescriptor> = [
    {
      id: 'anthropic-messages-general',
      providerId: 'anthropic',
      displayName: 'Anthropic Messages Model (адаптер)',
      description: 'Официальный контракт Anthropic Messages API для текста, кода, анализа и документов (mock-режим).',
      capabilities: ['chat', 'reasoning', 'code', 'vision'],
      extendedCapabilities: ['text', 'coding', 'analysis', 'documents', 'images'],
      capabilitiesVerified: false,
      contextWindow: 200_000,
      maxOutputTokens: 8_192,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.003,
      outputCostPer1kUsd: 0.015,
    },
  ];
}
