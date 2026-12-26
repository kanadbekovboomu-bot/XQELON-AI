/**
 * Contracts for parallel execution, consensus aggregation, and failover routing.
 * Prepared for Stage 2+ implementation.
 */

import type { RoutingStrategy } from '../../shared/types.ts';

export interface FailoverPolicy {
  strategy: 'failover';
  primaryModelId: string;
  fallbackModelIds: string[];
  timeoutMs: number;
  retryOnStatusCodes: number[];
}

export interface ParallelExecutionPlan {
  strategy: 'parallel';
  targetModelIds: string[];
  aggregationMode: 'collect_all' | 'fastest_first' | 'judge_synthesis';
  timeoutMs: number;
}

export interface SingleModelPlan {
  strategy: 'single';
  targetModelId: string;
  timeoutMs: number;
}

export type ExecutionPlan = SingleModelPlan | FailoverPolicy | ParallelExecutionPlan;

export const ROUTING_STRATEGY_DESCRIPTIONS: ReadonlyArray<{
  id: RoutingStrategy;
  label: string;
  description: string;
  status: 'planned';
}> = [
  {
    id: 'single',
    label: 'Одна модель',
    description: 'Прямая маршрутизация запроса в выбранную модель.',
    status: 'planned',
  },
  {
    id: 'failover',
    label: 'Резервное переключение',
    description: 'Автоматический переход к резервной модели при сбое или таймауте основной.',
    status: 'planned',
  },
  {
    id: 'parallel',
    label: 'Параллельный запуск',
    description: 'Одновременный опрос нескольких моделей и объединение ответов.',
    status: 'planned',
  },
];
