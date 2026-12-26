/**
 * DAG Task Planner for XQELON AI Core (Stage 3).
 * Decomposes an analyzed request into ordered subtasks with explicit dependencies,
 * execution waves, retry policies, timeouts, and human-approval gates.
 */

import type {
  AICoreExecutorKind,
  AICorePlanStrategy,
  AICoreRequestAnalysis,
} from '../../shared/ai-core-types.ts';

export interface PlannedSubtaskSpec {
  stepKey: string;
  orderIndex: number;
  title: string;
  description: string;
  executorKind: AICoreExecutorKind;
  dependsOn: string[];
  maxRetries: number;
  timeoutMs: number;
  requiresApproval: boolean;
  approvalReason: string | null;
}

export interface GeneratedExecutionPlan {
  strategy: AICorePlanStrategy;
  executionOrder: string[];
  waves: string[][];
  summary: string;
  subtasks: PlannedSubtaskSpec[];
}

export class CyclicPlanError extends Error {
  readonly code = 'PLAN_CYCLE_DETECTED';
  constructor(message = 'В плане выполнения обнаружена циклическая зависимость подзадач.') {
    super(message);
    this.name = 'CyclicPlanError';
  }
}

export function computeExecutionWaves(subtasks: ReadonlyArray<PlannedSubtaskSpec>): {
  executionOrder: string[];
  waves: string[][];
} {
  const byKey = new Map(subtasks.map((s) => [s.stepKey, s]));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const s of subtasks) {
    inDegree.set(s.stepKey, 0);
    dependents.set(s.stepKey, []);
  }

  for (const s of subtasks) {
    for (const dep of s.dependsOn) {
      if (!byKey.has(dep)) continue;
      inDegree.set(s.stepKey, (inDegree.get(s.stepKey) ?? 0) + 1);
      dependents.get(dep)!.push(s.stepKey);
    }
  }

  const waves: string[][] = [];
  const executionOrder: string[] = [];
  let ready = subtasks
    .filter((s) => (inDegree.get(s.stepKey) ?? 0) === 0)
    .map((s) => s.stepKey);

  while (ready.length > 0) {
    waves.push([...ready]);
    const nextReady: string[] = [];
    for (const key of ready) {
      executionOrder.push(key);
      for (const child of dependents.get(key) ?? []) {
        const nextDeg = (inDegree.get(child) ?? 0) - 1;
        inDegree.set(child, nextDeg);
        if (nextDeg === 0) {
          nextReady.push(child);
        }
      }
    }
    ready = nextReady;
  }

  if (executionOrder.length !== subtasks.length) {
    throw new CyclicPlanError();
  }

  return { executionOrder, waves };
}

export function buildExecutionPlan(
  prompt: string,
  analysis: AICoreRequestAnalysis,
): GeneratedExecutionPlan {
  const subtasks: PlannedSubtaskSpec[] = [];

  const pushStep = (spec: Omit<PlannedSubtaskSpec, 'orderIndex'>) => {
    subtasks.push({ ...spec, orderIndex: subtasks.length });
  };

  pushStep({
    stepKey: 'ingest_context',
    title: 'Сбор запроса и контекста',
    description:
      analysis.contextMessageCount > 0
        ? `Проверка формулировки задачи и ${analysis.contextMessageCount} сообщений диалога.`
        : 'Нормализация текста задачи и проверка ограничений безопасности.',
    executorKind: 'core_internal',
    dependsOn: [],
    maxRetries: 1,
    timeoutMs: 5_000,
    requiresApproval: false,
    approvalReason: null,
  });

  pushStep({
    stepKey: 'validate_policy',
    title: 'Проверка политики и рисков',
    description: `Оценка категории риска (${analysis.risk.level}) и необходимых разрешений перед выполнением.`,
    executorKind: 'core_internal',
    dependsOn: ['ingest_context'],
    maxRetries: 1,
    timeoutMs: 5_000,
    requiresApproval: false,
    approvalReason: null,
  });

  let tailDeps: string[] = ['validate_policy'];

  if (analysis.complexity === 'complex' || analysis.complexity === 'critical') {
    pushStep({
      stepKey: 'decompose_requirements',
      title: 'Структурная декомпозиция требований',
      description: `Разделение сложного запроса (сложность ${analysis.complexityScore}/100) на проверяемые критерии и ограничения.`,
      executorKind: 'core_internal',
      dependsOn: ['validate_policy'],
      maxRetries: 2,
      timeoutMs: 8_000,
      requiresApproval: false,
      approvalReason: null,
    });
    tailDeps = ['decompose_requirements'];
  }

  if (analysis.intent === 'automation') {
    pushStep({
      stepKey: 'prepare_agent_contract',
      title: 'Подготовка контракта AI-агента',
      description: 'Формирование спецификации для будущего модуля AI Agents (выполнение агентов запланировано на этапе 8).',
      executorKind: 'agent_reserved',
      dependsOn: [...tailDeps],
      maxRetries: 1,
      timeoutMs: 5_000,
      requiresApproval: false,
      approvalReason: null,
    });
    tailDeps = [...tailDeps, 'prepare_agent_contract'];
  }

  if (analysis.requiresExternalAi) {
    pushStep({
      stepKey: 'prepare_external_handoff',
      title: 'Подготовка запроса для внешних AI',
      description: `Формирование моделе-независимого пакета (capabilities: ${analysis.recommendedCapabilities.join(', ')}) без вызова платных API.`,
      executorKind: 'external_ai_bridge',
      dependsOn: [...tailDeps],
      maxRetries: 1,
      timeoutMs: 6_000,
      requiresApproval: false,
      approvalReason: null,
    });
    tailDeps = ['prepare_external_handoff'];
  }

  if (analysis.risk.requiresHumanApproval) {
    const approvalReason =
      analysis.risk.reasons.join(' ') || 'Требуется явное подтверждение пользователя для потенциально опасного действия.';
    pushStep({
      stepKey: 'human_approval_gate',
      title: 'Ожидание подтверждения пользователя',
      description: 'Блокировка чувствительного действия до получения явного решения approve / reject.',
      executorKind: 'human_approval',
      dependsOn: [...tailDeps],
      maxRetries: 0,
      timeoutMs: 60_000,
      requiresApproval: true,
      approvalReason,
    });
    tailDeps = ['human_approval_gate'];

    pushStep({
      stepKey: 'execute_guarded_action',
      title: 'Контролируемое выполнение подтверждённого плана',
      description: 'Фиксация разрешения пользователя и подготовка безопасного сценария выполнения (необратимые внешние действия в этапе 3 не запускаются).',
      executorKind: 'core_internal',
      dependsOn: ['human_approval_gate'],
      maxRetries: 1,
      timeoutMs: 8_000,
      requiresApproval: false,
      approvalReason: null,
    });
    tailDeps = ['execute_guarded_action'];
  }

  pushStep({
    stepKey: 'verify_and_synthesize',
    title: 'Проверка и сборка итогового отчёта',
    description: 'Агрегация результатов подзадач, проверка целостности выполнения и формирование структурированного ответа ядра.',
    executorKind: 'core_internal',
    dependsOn: [...tailDeps],
    maxRetries: 1,
    timeoutMs: 6_000,
    requiresApproval: false,
    approvalReason: null,
  });

  const { executionOrder, waves } = computeExecutionWaves(subtasks);

  let strategy: AICorePlanStrategy = 'local_deterministic';
  if (analysis.risk.requiresHumanApproval) {
    strategy = 'approval_guarded';
  } else if (analysis.requiresExternalAi) {
    strategy = 'hybrid_handoff';
  }

  const shortPrompt = prompt.replace(/\s+/g, ' ').trim().slice(0, 72);
  const summary = `Сформирован план (${strategy}): ${subtasks.length} шагов в ${waves.length} волнах для задачи «${shortPrompt}${prompt.length > 72 ? '...' : ''}».`;

  return {
    strategy,
    executionOrder,
    waves,
    summary,
    subtasks,
  };
}
