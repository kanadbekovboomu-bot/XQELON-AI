/**
 * Model Capability Registry for XQELON AI Model Router (Stage 4).
 * Defines the 8 canonical capability dimensions and maps Stage 3 Core intents
 * to conservative required capabilities without inventing unsupported features.
 */

import type { ModelCapability } from '../../shared/model-router-types.ts';
import type { AICoreIntent } from '../../shared/ai-core-types.ts';

export interface CapabilityDefinition {
  id: ModelCapability;
  label: string;
  description: string;
}

export const MODEL_CAPABILITY_CATALOG: ReadonlyArray<CapabilityDefinition> = [
  {
    id: 'text',
    label: 'Текст',
    description: 'Обработка, редактирование и генерация естественного текста.',
  },
  {
    id: 'coding',
    label: 'Программирование',
    description: 'Анализ, проектирование и генерация программного кода.',
  },
  {
    id: 'analysis',
    label: 'Анализ',
    description: 'Логическое рассуждение, сравнение вариантов и разбор задач.',
  },
  {
    id: 'documents',
    label: 'Документы',
    description: 'Работа с большими текстовыми документами и структурированными файлами.',
  },
  {
    id: 'images',
    label: 'Изображения',
    description: 'Распознавание и анализ визуальных изображений.',
  },
  {
    id: 'video',
    label: 'Видео',
    description: 'Анализ видеоматериалов и покадровых сцен.',
  },
  {
    id: 'audio',
    label: 'Аудио',
    description: 'Обработка и транскрибация аудиозаписей.',
  },
  {
    id: 'multimodal',
    label: 'Мультимодальность',
    description: 'Совместная обработка текста и медиаданных в одном запросе.',
  },
];

export function supportsAllCapabilities(
  modelCapabilities: ReadonlyArray<ModelCapability>,
  requiredCapabilities: ReadonlyArray<ModelCapability>,
): boolean {
  const available = new Set(modelCapabilities);
  return requiredCapabilities.every((cap) => available.has(cap));
}

export function inferRequiredCapabilities(
  intent: AICoreIntent,
  legacyCapabilities: ReadonlyArray<'chat' | 'reasoning' | 'code' | 'vision' | 'tools'> = [],
): ModelCapability[] {
  const required = new Set<ModelCapability>();

  if (intent === 'code_engineering') {
    required.add('coding');
    required.add('analysis');
  } else if (intent === 'data_analysis' || intent === 'research' || intent === 'planning') {
    required.add('text');
    required.add('analysis');
  } else {
    required.add('text');
  }

  for (const cap of legacyCapabilities) {
    if (cap === 'code') required.add('coding');
    if (cap === 'reasoning') required.add('analysis');
    if (cap === 'vision') {
      required.add('images');
      required.add('multimodal');
    }
    if (cap === 'chat') required.add('text');
  }

  return Array.from(required);
}
