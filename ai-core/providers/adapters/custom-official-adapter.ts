/**
 * Extensible template adapter for additional official AI provider APIs.
 * Keeps capabilities intentionally conservative until verified.
 */

import { BaseMockOfficialAdapter, type ExtendedModelDescriptor } from './base-mock-adapter.ts';

export class CustomOfficialApiAdapter extends BaseMockOfficialAdapter {
  readonly id = 'custom-official-api';
  readonly name = 'Другие официальные API';
  readonly officialApiType = 'Model-Independent Official REST Adapter';
  readonly envKeyName = 'CUSTOM_AI_API_KEY';
  readonly isPaid = true;

  protected readonly catalog: ReadonlyArray<ExtendedModelDescriptor> = [
    {
      id: 'custom-official-text',
      providerId: 'custom-official-api',
      displayName: 'Custom Official API Model (шаблон)',
      description: 'Расширяемый шаблон для будущих официальных провайдеров (mock-режим).',
      capabilities: ['chat', 'reasoning'],
      extendedCapabilities: ['text', 'analysis'],
      capabilitiesVerified: false,
      contextWindow: 32_000,
      maxOutputTokens: 4_096,
      supportsStreaming: false,
      isPaid: true,
      inputCostPer1kUsd: 0,
      outputCostPer1kUsd: 0,
    },
  ];
}
