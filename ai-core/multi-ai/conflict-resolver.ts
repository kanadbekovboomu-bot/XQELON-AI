/**
 * Conflict Resolution Module for XQELON Multi-AI System (Stage 5).
 * Turns detected contradictions into tracked conflict items, flags missing data,
 * escalates unresolved items to the user, and preserves resolution history.
 * Never fabricates facts to resolve disagreements.
 */

import type {
  MultiAIConflictDTO,
  MultiAIConflictHistoryEntry,
  MultiAIConflictStatus,
  MultiAIContradictionItem,
} from '../../shared/multi-ai-types.ts';

export function buildConflictsFromComparison(params: {
  runId: string;
  contradictions: ReadonlyArray<MultiAIContradictionItem>;
}): Array<{
  runId: string;
  conflictKey: string;
  topic: string;
  severity: MultiAIConflictDTO['severity'];
  claims: MultiAIConflictDTO['claims'];
  missingData: string;
  status: MultiAIConflictStatus;
  history: MultiAIConflictHistoryEntry[];
}> {
  const now = new Date().toISOString();
  return params.contradictions.map((item, idx) => {
    const initialStatus: MultiAIConflictStatus =
      item.severity === 'high' ? 'escalated_to_user' : 'needs_verification';
    return {
      runId: params.runId,
      conflictKey: `conflict-${idx + 1}`,
      topic: item.topic,
      severity: item.severity,
      claims: item.claims.map((c) => ({ ...c })),
      missingData: item.missingData,
      status: initialStatus,
      history: [
        {
          at: now,
          actorUserId: null,
          status: initialStatus,
          note:
            initialStatus === 'escalated_to_user'
              ? 'Обнаружено критичное противоречие между моделями. Передано пользователю без выдумывания фактов.'
              : 'Запрошена дополнительная проверка из-за расхождения между ответами моделей.',
        },
      ],
    };
  });
}

export function appendConflictResolutionHistory(
  existing: MultiAIConflictDTO,
  params: {
    actorUserId: string;
    nextStatus: MultiAIConflictStatus;
    note: string;
  },
): {
  status: MultiAIConflictStatus;
  resolutionNote: string;
  resolvedByUserId: string | null;
  history: MultiAIConflictHistoryEntry[];
} {
  const entry: MultiAIConflictHistoryEntry = {
    at: new Date().toISOString(),
    actorUserId: params.actorUserId,
    status: params.nextStatus,
    note: params.note,
  };
  return {
    status: params.nextStatus,
    resolutionNote: params.note,
    resolvedByUserId: params.nextStatus === 'resolved' ? params.actorUserId : existing.resolvedByUserId,
    history: [...existing.history, entry],
  };
}
