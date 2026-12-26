/**
 * Google Gemini official adapter contract (@google/genai).
 * Stage 4 operates in mock-only mode — zero live/paid calls are executed.
 */

import { BaseMockOfficialAdapter, type ExtendedModelDescriptor } from './base-mock-adapter.ts';

export class GoogleGeminiAdapter extends BaseMockOfficialAdapter {
  readonly id = 'google-gemini';
  readonly name = 'Google Gemini API';
  readonly officialApiType = '@google/genai';
  readonly envKeyName = 'GEMINI_API_KEY';
  readonly isPaid = true;

  protected readonly catalog: ReadonlyArray<ExtendedModelDescriptor> = [
    {
      id: 'gemini-2.5-flash',
      providerId: 'google-gemini',
      displayName: 'Gemini 2.5 Flash (адаптер)',
      description: 'Быстрая мультимодальная модель через официальный @google/genai (mock-режим).',
      capabilities: ['chat', 'reasoning', 'code', 'vision', 'tools'],
      extendedCapabilities: ['text', 'coding', 'analysis', 'documents', 'images', 'audio', 'video', 'multimodal'],
      capabilitiesVerified: false,
      contextWindow: 1_048_576,
      maxOutputTokens: 65_536,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.0003,
      outputCostPer1kUsd: 0.0025,
    },
    {
      id: 'gemini-2.5-pro',
      providerId: 'google-gemini',
      displayName: 'Gemini 2.5 Pro (адаптер)',
      description: 'Расширенные рассуждения, код и крупные документы через @google/genai (mock-режим).',
      capabilities: ['chat', 'reasoning', 'code', 'vision', 'tools'],
      extendedCapabilities: ['text', 'coding', 'analysis', 'documents', 'images', 'audio', 'video', 'multimodal'],
      capabilitiesVerified: false,
      contextWindow: 1_048_576,
      maxOutputTokens: 65_536,
      supportsStreaming: true,
      isPaid: true,
      inputCostPer1kUsd: 0.00125,
      outputCostPer1kUsd: 0.01,
    },
  ];
}
