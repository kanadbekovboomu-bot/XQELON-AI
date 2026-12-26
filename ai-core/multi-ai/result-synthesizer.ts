/**
 * Result Synthesizer for XQELON Multi-AI System (Stage 5).
 * Merges verified parts, deduplicates overlapping points, retains key details,
 * and transparently surfaces uncertainties and unresolved contradictions.
 */

import type {
  MultiAIComparisonDTO,
  MultiAIConflictDTO,
  MultiAIModelResultDTO,
  MultiAISynthesisDTO,
  MultiAIVerificationDTO,
} from '../../shared/multi-ai-types.ts';

const SYNTHESIS_DISCLAIMER =
  'Итоговый синтез собран из mock-ответов (isMock=true) без реальных обращений к платным внешним LLM и без выдумывания фактов при противоречиях.';

function normalizeLineKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function synthesizeMultiAIResults(params: {
  runId: string;
  prompt: string;
  results: ReadonlyArray<MultiAIModelResultDTO>;
  comparison: Omit<MultiAIComparisonDTO, 'id' | 'createdAt'>;
  verifications: ReadonlyArray<Omit<MultiAIVerificationDTO, 'id' | 'createdAt'>>;
  conflicts: ReadonlyArray<MultiAIConflictDTO>;
}): Omit<MultiAISynthesisDTO, 'id' | 'createdAt'> {
  const verifiedResultIds = new Set(
    params.verifications.filter((v) => v.resultId && v.passed).map((v) => v.resultId!),
  );

  const combinedPoints: string[] = [];
  const importantDetails: string[] = [];
  const seenKeys = new Set<string>();
  let deduplicatedCount = 0;

  // Prefer verified mock results first, then non-failed fallback lines clearly flagged
  const candidateResults = params.results.filter((r) => r.status === 'success' && r.content.trim().length > 0);

  for (const res of candidateResults) {
    const isVerified = verifiedResultIds.has(res.id);
    const sentences = res.content
      .split(/(?<=[.!?\n])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);

    for (const sentence of sentences) {
      const key = normalizeLineKey(sentence);
      if (!key) continue;
      if (seenKeys.has(key)) {
        deduplicatedCount += 1;
        continue;
      }
      seenKeys.add(key);

      if (isVerified) {
        combinedPoints.push(`[${res.modelId} • mock] ${sentence}`);
      } else {
        importantDetails.push(`[${res.modelId} • требует проверки] ${sentence}`);
      }
    }
  }

  const uncertainties: string[] = [];
  if (params.results.every((r) => r.isMock)) {
    uncertainties.push('Все исходные ответы сгенерированы mock-адаптерами (реальные LLM не вызывались).');
  }
  if (params.comparison.missingParts.length > 0) {
    uncertainties.push(
      `Ключевые термины задачи, слабо отражённые в ответах: ${params.comparison.missingParts.join(', ')}.`,
    );
  }
  if (params.comparison.incompleteResults.length > 0) {
    uncertainties.push(
      `Неполных или завершившихся сбоем ответов: ${params.comparison.incompleteResults.length}.`,
    );
  }

  const unresolvedConflicts = params.conflicts.filter((c) => c.status !== 'resolved');
  const unresolvedConflictIds = unresolvedConflicts.map((c) => c.id);
  if (unresolvedConflicts.length > 0) {
    uncertainties.push(
      `Неразрешённых противоречий: ${unresolvedConflicts.length}. Факты не выдумывались — требуется решение пользователя.`,
    );
  }

  const sources = candidateResults.map((r) => ({
    resultId: r.id,
    providerId: r.providerId,
    modelId: r.modelId,
    isMock: r.isMock,
  }));

  const summary =
    candidateResults.length === 0
      ? 'Не удалось получить успешные ответы для синтеза.'
      : unresolvedConflicts.length > 0
        ? `Синтез собран из ${candidateResults.length} mock-ответов (${verifiedResultIds.size} без выявленных противоречий). Обнаружены неразрешённые противоречия (${unresolvedConflicts.length}) — требуется проверка пользователя.`
        : `Синтез собран из ${candidateResults.length} независимых mock-ответов (дедуплицировано пунктов: ${deduplicatedCount}).`;

  return {
    runId: params.runId,
    summary,
    combinedPoints: combinedPoints.slice(0, 18),
    importantDetails: importantDetails.slice(0, 12),
    uncertainties,
    unresolvedConflictIds,
    deduplicatedCount,
    sources,
    isMock: true,
    honestDisclaimer: SYNTHESIS_DISCLAIMER,
  };
}
