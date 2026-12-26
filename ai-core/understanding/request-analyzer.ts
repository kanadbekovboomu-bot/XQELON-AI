/**
 * Deterministic Request Understanding Engine for XQELON AI Core (Stage 3).
 *
 * IMPORTANT: This module uses transparent rule-based heuristics (RU/EN).
 * It is NOT a trained neural language model and does NOT call external LLM APIs.
 */

import type {
  AICoreComplexity,
  AICoreIntent,
  AICoreRequestAnalysis,
} from '../../shared/ai-core-types.ts';
import { assessActionRisk } from '../safety/approval-gate.ts';

export interface ContextMessageInput {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

const INTENT_LABELS: Record<AICoreIntent, string> = {
  question: 'Информационный вопрос',
  planning: 'Планирование и декомпозиция задачи',
  code_engineering: 'Разработка и архитектура ПО',
  data_analysis: 'Анализ данных и отчётность',
  research: 'Исследование и сравнение вариантов',
  automation: 'Автоматизация и сценарии агентов',
  high_risk_action: 'Критичное действие (требуется подтверждение)',
  conversation: 'Общий запрос / диалог',
};

const INTENT_PATTERNS: ReadonlyArray<{ intent: AICoreIntent; patterns: RegExp[]; signal: string }> = [
  {
    intent: 'code_engineering',
    patterns: [
      /(?<![\p{L}\p{N}_])(код\p{L}*|скрипт\p{L}*|api|backend|frontend|typescript|react|express|sql|postgres\p{L}*|миграц\p{L}*|тест\p{L}*|архитектур\p{L}*|баг\p{L}*|рефактор\p{L}*|docker|ci\/cd)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(code|script|debug|refactor|endpoint|database|schema|migration|unit test|architecture|deploy)(?![\p{L}\p{N}_])/iu,
    ],
    signal: 'code_keywords',
  },
  {
    intent: 'planning',
    patterns: [
      /(?<![\p{L}\p{N}_])(план\p{L}*|дорожн\p{L}*\s+карт\p{L}*|этап\p{L}*|шаг\p{L}*|стратеги\p{L}*|декомпозиц\p{L}*|расписан\p{L}*|задач\p{L}*|roadmap)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(plan|roadmap|steps|milestone|strategy|decompose|schedule|workflow)(?![\p{L}\p{N}_])/iu,
    ],
    signal: 'planning_keywords',
  },
  {
    intent: 'data_analysis',
    patterns: [
      /(?<![\p{L}\p{N}_])(анализ\p{L}*|метрик\p{L}*|таблиц\p{L}*|статистик\p{L}*|график\p{L}*|отчёт\p{L}*|выборк\p{L}*|csv|json|сравн\p{L}*\s+цифр\p{L}*)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(analyze|metrics|statistics|chart|report|dataset|csv|aggregate|benchmark)(?![\p{L}\p{N}_])/iu,
    ],
    signal: 'data_keywords',
  },
  {
    intent: 'research',
    patterns: [
      /(?<![\p{L}\p{N}_])(исследу\p{L}*|сравн\p{L}*|подбери|найди\s+информац\p{L}*|обзор\p{L}*|плюсы\s+и\s+минусы|альтернатив\p{L}*|рекоменд\p{L}*)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(research|compare|pros and cons|alternatives|recommend|overview|investigate)(?![\p{L}\p{N}_])/iu,
    ],
    signal: 'research_keywords',
  },
  {
    intent: 'automation',
    patterns: [
      /(?<![\p{L}\p{N}_])(автоматизир\p{L}*|агент\p{L}*|инструмент\p{L}*|уведомлен\p{L}*|отправ\p{L}*|cron|webhook|интеграц\p{L}*)(?![\p{L}\p{N}_])/iu,
      /(?<![\p{L}\p{N}_])(automate|agent|tool|webhook|cron|integration|pipeline|trigger)(?![\p{L}\p{N}_])/iu,
    ],
    signal: 'automation_keywords',
  },
  {
    intent: 'question',
    patterns: [
      /^(как|что|почему|зачем|когда|где|сколько|можно\s+ли)(?![\p{L}\p{N}_])/iu,
      /^(how|what|why|when|where|can|could|should|is|are)(?![\p{L}\p{N}_])/iu,
      /\?$/u,
    ],
    signal: 'question_structure',
  },
];

const EXTERNAL_AI_PATTERNS: ReadonlyArray<{ pattern: RegExp; capability: 'chat' | 'reasoning' | 'code' | 'vision' | 'tools'; reason: string }> = [
  {
    pattern: /(?<![\p{L}\p{N}_])(напиш\p{L}*\s+(?:текст|стать\p{L}*|письм\p{L}*|код|архитектур\p{L}*|функц\p{L}*|класс|модул\p{L}*)|сгенериру\p{L}*|перевед\p{L}*|объясн\p{L}*\s+подробн\p{L}*|резюмир\p{L}*|состав\p{L}*\s+описан\p{L}*)(?![\p{L}\p{N}_])/iu,
    capability: 'chat',
    reason: 'Требуется генерация или переработка естественного текста (будет доступна через провайдеров этапа 4).',
  },
  {
    pattern: /(?<![\p{L}\p{N}_])(write\s+(?:code|article|email|essay|summary)|generate|translate|summarize|explain\s+in\s+detail)(?![\p{L}\p{N}_])/iu,
    capability: 'chat',
    reason: 'Requires natural-language generation or synthesis (available via Stage 4 official API providers).',
  },
  {
    pattern: /(?<![\p{L}\p{N}_])(изображен\p{L}*|картинк\p{L}*|фото|скриншот|видео|аудио|распозна\p{L}*)(?![\p{L}\p{N}_])/iu,
    capability: 'vision',
    reason: 'Требуется мультимодальная обработка медиафайлов через внешние модели.',
  },
  {
    pattern: /(?<![\p{L}\p{N}_])(image|photo|screenshot|vision|video|audio|transcribe)(?![\p{L}\p{N}_])/iu,
    capability: 'vision',
    reason: 'Requires multimodal processing through compatible external providers.',
  },
];

function detectLanguage(text: string): 'ru' | 'en' | 'mixed' {
  const hasCyrillic = /[а-яё]/i.test(text);
  const hasLatin = /[a-z]/i.test(text);
  if (hasCyrillic && hasLatin) return 'mixed';
  if (hasCyrillic) return 'ru';
  return 'en';
}

function summarizeContext(contextMessages: ReadonlyArray<ContextMessageInput>): string {
  if (contextMessages.length === 0) {
    return 'Предыдущий контекст диалога отсутствует (автономный запрос).';
  }
  const userCount = contextMessages.filter((m) => m.role === 'user').length;
  const lastUser = [...contextMessages].reverse().find((m) => m.role === 'user');
  const snippet = lastUser
    ? lastUser.content.replace(/\s+/g, ' ').trim().slice(0, 80)
    : '';
  return `Учтено сообщений в контексте: ${contextMessages.length} (от пользователя: ${userCount})${snippet ? `. Последний контекст: «${snippet}${lastUser && lastUser.content.length > 80 ? '...' : ''}»` : ''}.`;
}

export function analyzeRequest(
  prompt: string,
  contextMessages: ReadonlyArray<ContextMessageInput> = [],
): AICoreRequestAnalysis {
  const normalized = prompt.trim();
  const risk = assessActionRisk(normalized);
  const signals: string[] = [];

  let matchedIntent: AICoreIntent = 'conversation';
  for (const candidate of INTENT_PATTERNS) {
    if (candidate.patterns.some((pattern) => pattern.test(normalized))) {
      matchedIntent = candidate.intent;
      signals.push(candidate.signal);
      break;
    }
  }

  if (risk.requiresHumanApproval && (risk.level === 'critical' || risk.level === 'high')) {
    matchedIntent = 'high_risk_action';
    signals.push(`risk:${risk.level}`);
  }

  const wordCount = normalized.split(/\s+/).filter(Boolean).length;
  const clauseCount = normalized.split(/[;\n]+|(?:\s+и\s+|\s+затем\s+|\s+а\s+потом\s+|\s+then\s+|\s+and\s+)/iu).filter(Boolean).length;
  const hasStructuredList = /(^|\n)\s*(\d+[.)]|[-*])\s+/u.test(normalized);

  let complexityScore = 15;
  complexityScore += Math.min(30, Math.round(wordCount * 0.8));
  complexityScore += Math.min(20, Math.max(0, clauseCount - 1) * 7);
  if (hasStructuredList) {
    complexityScore += 15;
    signals.push('structured_list');
  }
  if (contextMessages.length > 0) {
    complexityScore += Math.min(10, contextMessages.length * 2);
    signals.push('has_context');
  }
  if (matchedIntent === 'code_engineering' || matchedIntent === 'planning' || matchedIntent === 'data_analysis') {
    complexityScore += 12;
  }
  if (risk.requiresHumanApproval) {
    complexityScore += risk.level === 'critical' ? 22 : 12;
  }
  complexityScore = Math.max(5, Math.min(100, complexityScore));

  let complexity: AICoreComplexity = 'simple';
  if (risk.level === 'critical' || complexityScore >= 80) {
    complexity = 'critical';
  } else if (complexityScore >= 55) {
    complexity = 'complex';
  } else if (complexityScore >= 32) {
    complexity = 'moderate';
  }

  const requiredTools = new Set<string>(['task_planner', 'verification_check']);
  if (contextMessages.length > 0) requiredTools.add('context_reader');
  if (matchedIntent === 'code_engineering') requiredTools.add('code_analyzer');
  if (matchedIntent === 'data_analysis') requiredTools.add('data_validator');
  if (matchedIntent === 'research') requiredTools.add('memory_lookup');
  if (matchedIntent === 'automation') requiredTools.add('agent_registry');
  if (risk.requiresHumanApproval) requiredTools.add('approval_gate');

  const capabilities = new Set<'chat' | 'reasoning' | 'code' | 'vision' | 'tools'>();
  let requiresExternalAi = false;
  let externalAiReason: string | null = null;

  for (const rule of EXTERNAL_AI_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      requiresExternalAi = true;
      capabilities.add(rule.capability);
      if (!externalAiReason) externalAiReason = rule.reason;
      signals.push(`external:${rule.capability}`);
    }
  }

  if (matchedIntent === 'code_engineering') {
    capabilities.add('code');
    capabilities.add('reasoning');
    if (wordCount >= 8) {
      requiresExternalAi = true;
      externalAiReason ??=
        'Генерация или глубокий разбор программного кода потребует подключения внешнего ИИ-провайдера на этапе 4.';
    }
  } else if (matchedIntent === 'research' || matchedIntent === 'data_analysis') {
    capabilities.add('reasoning');
    requiresExternalAi = true;
    externalAiReason ??=
      'Синтез выводов и исследовательское сравнение потребуют подключения внешних ИИ-моделей на этапе 4.';
  } else if (matchedIntent === 'planning' && complexityScore >= 55) {
    capabilities.add('reasoning');
    requiresExternalAi = true;
    externalAiReason ??=
      'Базовый DAG-план построен собственным ядром; детализированное наполнение доступно через внешние модели этапа 4.';
  } else if (matchedIntent === 'question' || matchedIntent === 'conversation') {
    capabilities.add('chat');
    if (wordCount >= 5) {
      requiresExternalAi = true;
      externalAiReason ??=
        'Свободный текстовый ответ не имитируется ядром — подготовлен запрос для официальных провайдеров этапа 4.';
    }
  }

  if (requiresExternalAi) {
    requiredTools.add('external_ai_bridge');
  }
  if (capabilities.size === 0) {
    capabilities.add('reasoning');
  }

  return {
    engine: 'deterministic_heuristic_analyzer',
    intent: matchedIntent,
    intentLabel: INTENT_LABELS[matchedIntent],
    complexity,
    complexityScore,
    language: detectLanguage(normalized),
    contextMessageCount: contextMessages.length,
    contextSummary: summarizeContext(contextMessages),
    requiredTools: Array.from(requiredTools),
    requiresExternalAi,
    externalAiReason,
    recommendedCapabilities: Array.from(capabilities),
    risk,
    signals,
  };
}
