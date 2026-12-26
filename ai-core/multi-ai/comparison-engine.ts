/**
 * Response Comparison Engine for XQELON Multi-AI System (Stage 5).
 * Deterministically identifies matching statements, polarity/numeric contradictions,
 * incomplete answers, and missing prompt aspects.
 *
 * HONESTY INVARIANT:
 * Heuristic text comparison is NOT objective factual verification.
 */

import type {
  MultiAIComparisonDTO,
  MultiAIContradictionItem,
  MultiAIModelResultDTO,
} from '../../shared/multi-ai-types.ts';

const COMPARISON_DISCLAIMER =
  'Сравнение выполнено детерминированным эвристическим анализатором (по лексике, полярности и числам). Совпадение ответов НЕ является объективной проверкой фактов.';

const STOP_WORDS = new Set([
  'и', 'в', 'на', 'с', 'по', 'для', 'от', 'до', 'из', 'к', 'о', 'не', 'да', 'но', 'или', 'как', 'что',
  'это', 'при', 'без', 'над', 'под', 'между', 'через', 'после', 'перед', 'все', 'вся', 'всех', 'так',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'not', 'but', 'can', 'will',
]);

const NEGATION_PATTERN =
  /(?<![\p{L}\p{N}_])(не\s+(?:поддержива|рекоменд|следует|нужно|допуска|включ|требу)|запрещ|нельзя|отключ|невозмож|cannot|disabled|forbidden|not\s+supported|not\s+recommended|false|нет)(?=[\p{L}\p{N}_]|$)/iu;

const AFFIRMATIVE_PATTERN =
  /(?<![\p{L}\p{N}_])(поддержива|рекоменд|следует|нужно|допуска|включ|требу|разреш|можно|подходит|supported|recommended|enabled|allowed|true|да)(?=[\p{L}\p{N}_]|$)/iu;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function splitStatements(content: string): string[] {
  return content
    .split(/(?<=[.!?;\n])\s+/)
    .map((line) => line.replace(/^[-*•\d.)]+\s*/, '').trim())
    .filter((line) => line.length >= 12);
}

function detectPolarity(statement: string): 'positive' | 'negative' | 'neutral' {
  const hasNeg = NEGATION_PATTERN.test(statement);
  const hasPos = AFFIRMATIVE_PATTERN.test(statement);
  if (hasNeg && !hasPos) return 'negative';
  if (hasNeg && hasPos) return 'negative';
  if (hasPos) return 'positive';
  return 'neutral';
}

function extractNumbers(statement: string): string[] {
  return statement.match(/\b\d+(?:[.,]\d+)?%?\b/g) ?? [];
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const token of a) {
    if (b.has(token)) common += 1;
  }
  return common / (a.size + b.size - common);
}

export function compareMultiAIResults(params: {
  runId: string;
  prompt: string;
  results: ReadonlyArray<MultiAIModelResultDTO>;
  requiredTopics?: string[];
}): Omit<MultiAIComparisonDTO, 'id' | 'createdAt'> {
  const validResults = params.results.filter((r) => r.status === 'success' && r.content.trim().length > 0);
  const incompleteResults: MultiAIComparisonDTO['incompleteResults'] = [];

  for (const r of params.results) {
    if (r.status !== 'success') {
      incompleteResults.push({
        resultId: r.id,
        modelId: r.modelId,
        reason: `Статус выполнения: ${r.status}${r.errorMessage ? ` (${r.errorMessage})` : ''}.`,
      });
    } else if (r.content.trim().length < 40) {
      incompleteResults.push({
        resultId: r.id,
        modelId: r.modelId,
        reason: 'Ответ слишком короткий для полноценного покрытия задачи.',
      });
    }
  }

  // Extract normalized statement entries across valid results
  interface StatementEntry {
    resultId: string;
    modelId: string;
    providerId: string;
    statement: string;
    tokens: Set<string>;
    polarity: 'positive' | 'negative' | 'neutral';
    numbers: string[];
  }

  const entries: StatementEntry[] = [];
  for (const r of validResults) {
    for (const stmt of splitStatements(r.content)) {
      const tokens = new Set(tokenize(stmt));
      if (tokens.size < 2) continue;
      entries.push({
        resultId: r.id,
        modelId: r.modelId,
        providerId: r.providerId,
        statement: stmt.slice(0, 320),
        tokens,
        polarity: detectPolarity(stmt),
        numbers: extractNumbers(stmt),
      });
    }
  }

  const matchingClaims: MultiAIComparisonDTO['matchingClaims'] = [];
  const contradictions: MultiAIContradictionItem[] = [];
  const seenMatchKeys = new Set<string>();
  const seenConflictKeys = new Set<string>();

  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const a = entries[i];
      const b = entries[j];
      if (a.resultId === b.resultId) continue;

      const sim = jaccard(a.tokens, b.tokens);
      if (sim < 0.32) continue;

      const sharedTokens = Array.from(a.tokens).filter((t) => b.tokens.has(t));
      const topic = sharedTokens.slice(0, 4).join(', ') || 'общая тема';

      // Check polarity conflict
      const oppositePolarity =
        (a.polarity === 'positive' && b.polarity === 'negative') ||
        (a.polarity === 'negative' && b.polarity === 'positive');

      // Check numeric conflict (same statement topic, different explicit numbers)
      const numericConflict =
        sim >= 0.45 &&
        a.numbers.length > 0 &&
        b.numbers.length > 0 &&
        a.numbers[0] !== b.numbers[0];

      if (oppositePolarity || numericConflict) {
        const conflictKey = [a.resultId, b.resultId, topic].sort().join('|');
        if (!seenConflictKeys.has(conflictKey)) {
          seenConflictKeys.add(conflictKey);
          contradictions.push({
            topic,
            severity: oppositePolarity ? 'high' : 'medium',
            claims: [
              { resultId: a.resultId, modelId: a.modelId, providerId: a.providerId, statement: a.statement },
              { resultId: b.resultId, modelId: b.modelId, providerId: b.providerId, statement: b.statement },
            ],
            missingData: numericConflict
              ? `Модели указали разные числовые значения (${a.numbers[0]} vs ${b.numbers[0]}). Требуется проверка первоисточника.`
              : 'Обнаружены противоположные утверждения. Требуется ручная или инструментальная верификация фактов.',
          });
        }
        continue;
      }

      if (sim >= 0.42) {
        const matchKey = topic;
        if (!seenMatchKeys.has(matchKey)) {
          seenMatchKeys.add(matchKey);
          matchingClaims.push({
            topic,
            models: Array.from(new Set([a.modelId, b.modelId])),
            statement: a.statement,
          });
        }
      }
    }
  }

  // Task coverage & missing prompt parts
  const promptTokens = Array.from(new Set(tokenize(params.prompt)));
  const combinedTokens = new Set(validResults.flatMap((r) => tokenize(r.content)));
  const missingParts = promptTokens
    .filter((t) => !combinedTokens.has(t))
    .slice(0, 8);

  if (params.requiredTopics) {
    for (const topic of params.requiredTopics) {
      const normalized = topic.toLowerCase();
      if (!Array.from(combinedTokens).some((t) => t.includes(normalized) || normalized.includes(t))) {
        if (!missingParts.includes(topic)) missingParts.push(topic);
      }
    }
  }

  const taskAlignment = validResults.map((r) => {
    const rTokens = new Set(tokenize(r.content));
    const covered = promptTokens.filter((t) => rTokens.has(t)).length;
    const ratio = promptTokens.length === 0 ? 1 : Number((covered / promptTokens.length).toFixed(2));
    return {
      resultId: r.id,
      modelId: r.modelId,
      heuristicCoverageRatio: ratio,
      note: `Эвристическое покрытие ключевых терминов задачи: ${covered}/${promptTokens.length} (не является проверкой истинности).`,
    };
  });

  return {
    runId: params.runId,
    matchingClaims: matchingClaims.slice(0, 12),
    contradictions: contradictions.slice(0, 12),
    incompleteResults,
    missingParts,
    taskAlignment,
    honestDisclaimer: COMPARISON_DISCLAIMER,
  };
}
