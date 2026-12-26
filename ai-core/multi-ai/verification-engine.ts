/**
 * Independent Verification Engine for XQELON Multi-AI System (Stage 5).
 * Validates structure, completeness, contradictions, and mock labeling.
 *
 * CRITICAL INVARIANT:
 * Agreement between multiple models NEVER proves factual truthfulness.
 */

import type {
  MultiAIComparisonDTO,
  MultiAIModelResultDTO,
  MultiAIVerificationCheck,
  MultiAIVerificationDTO,
} from '../../shared/multi-ai-types.ts';

const CONSENSUS_WARNING =
  'Согласие нескольких моделей НЕ гарантирует достоверность: общие галлюцинации и ошибки обучающих данных возможны. В этапе 5 все ответы являются mock.';

export function verifyMultiAIResults(params: {
  runId: string;
  results: ReadonlyArray<MultiAIModelResultDTO>;
  comparison: Omit<MultiAIComparisonDTO, 'id' | 'createdAt'>;
  expectedSubtaskCount: number;
}): Array<Omit<MultiAIVerificationDTO, 'id' | 'createdAt'>> {
  const reports: Array<Omit<MultiAIVerificationDTO, 'id' | 'createdAt'>> = [];
  const contradictionResultIds = new Set<string>();

  for (const c of params.comparison.contradictions) {
    for (const claim of c.claims) {
      contradictionResultIds.add(claim.resultId);
    }
  }

  // Per-result structural & contradiction checks
  for (const r of params.results) {
    const structureValid =
      Boolean(r.providerId && r.modelId) &&
      (r.status !== 'success' || r.content.trim().length > 0) &&
      r.isMock === true;
    const completenessPassed = r.status === 'success' && r.content.trim().length >= 40;
    const hasContradictions = contradictionResultIds.has(r.id);

    const rejectionReasons: string[] = [];
    if (!structureValid) rejectionReasons.push('Нарушена структура ответа или флаг mock-происхождения.');
    if (!completenessPassed) {
      rejectionReasons.push(
        r.status === 'success'
          ? 'Ответ слишком короткий/неполный.'
          : `Результат не получен (статус: ${r.status}).`,
      );
    }
    if (hasContradictions) {
      rejectionReasons.push('Утверждение участвует в противоречии с другим ответом.');
    }

    const checks: MultiAIVerificationCheck[] = [
      {
        name: 'structure_valid',
        passed: structureValid,
        detail: structureValid
          ? 'Идентификаторы провайдера/модели, статус и флаг isMock корректны.'
          : 'Недостаточны метаданные ответа или нарушен mock-контракт.',
      },
      {
        name: 'completeness',
        passed: completenessPassed,
        detail: completenessPassed
          ? `Ответ содержит ${r.content.trim().length} символов.`
          : 'Ответ отсутствует или неполный.',
      },
      {
        name: 'no_contradictions',
        passed: !hasContradictions,
        detail: hasContradictions
          ? 'Обнаружены противоречия с другими участниками — требуется дополнительная проверка.'
          : 'Прямых противоречий эвристически не выявлено (не доказывает истинность).',
      },
    ];

    const passed = structureValid && completenessPassed && !hasContradictions;
    reports.push({
      runId: params.runId,
      resultId: r.id,
      passed,
      structureValid,
      completenessPassed,
      hasContradictions,
      requiresExtraCheck: !passed || r.isMock,
      checks,
      rejectionReasons,
      consensusWarning: CONSENSUS_WARNING,
    });
  }

  // Run-level aggregate verification report (resultId = null)
  const successCount = params.results.filter((r) => r.status === 'success').length;
  const allStructuresOk = reports.every((rep) => rep.structureValid);
  const runComplete = successCount >= params.expectedSubtaskCount && params.expectedSubtaskCount > 0;
  const hasAnyContradictions = params.comparison.contradictions.length > 0;
  const runRejectionReasons: string[] = [];

  if (!allStructuresOk) runRejectionReasons.push('Не все результаты прошли проверку структуры.');
  if (!runComplete) {
    runRejectionReasons.push(
      `Выполнено ${successCount} из ${params.expectedSubtaskCount} запланированных подзадач.`,
    );
  }
  if (hasAnyContradictions) {
    runRejectionReasons.push(
      `Выявлено противоречий: ${params.comparison.contradictions.length}. Требуется проверка пользователем.`,
    );
  }

  const runChecks: MultiAIVerificationCheck[] = [
    {
      name: 'all_results_structured',
      passed: allStructuresOk,
      detail: allStructuresOk
        ? 'Все ответы соответствуют схеме и помечены isMock=true.'
        : 'Обнаружены структурно некорректные результаты.',
    },
    {
      name: 'subtask_completeness',
      passed: runComplete,
      detail: `Успешных ответов: ${successCount}/${params.expectedSubtaskCount}.`,
    },
    {
      name: 'contradiction_free',
      passed: !hasAnyContradictions,
      detail: hasAnyContradictions
        ? `Найдены противоречия (${params.comparison.contradictions.length}).`
        : 'Явных противоречий не найдено.',
    },
    {
      name: 'no_blind_consensus_trust',
      passed: true,
      detail: 'Верификация не считает ответ истинным только из-за совпадения моделей.',
    },
    {
      name: 'mock_safety_enforced',
      passed: params.results.every((r) => r.isMock),
      detail: 'Все результаты получены через mock-адаптеры без реальных платных API.',
    },
  ];

  reports.push({
    runId: params.runId,
    resultId: null,
    passed: allStructuresOk && runComplete && !hasAnyContradictions,
    structureValid: allStructuresOk,
    completenessPassed: runComplete,
    hasContradictions: hasAnyContradictions,
    requiresExtraCheck: true, // Always true in mock Stage 5 or when contradictions exist
    checks: runChecks,
    rejectionReasons: runRejectionReasons,
    consensusWarning: CONSENSUS_WARNING,
  });

  return reports;
}
