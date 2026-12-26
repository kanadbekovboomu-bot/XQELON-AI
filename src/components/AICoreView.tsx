import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  AICoreSubtaskStatus,
  AICoreTaskDetailDTO,
  AICoreTaskStatus,
  AICoreTaskSummaryDTO,
} from '../../shared/ai-core-types.ts';
import type { ConversationDTO } from '../../shared/types.ts';
import {
  cancelAICoreTask,
  createAICoreTask,
  decideAICoreApproval,
  fetchAICoreTaskDetail,
  fetchAICoreTasks,
} from '../lib/api.ts';

interface AICoreViewProps {
  conversations: ConversationDTO[];
  isAdminOrOwner: boolean;
}

const STATUS_META: Record<AICoreTaskStatus, { label: string; className: string }> = {
  pending: { label: 'Ожидает', className: 'text-[#64748B] dark:text-[#94A3B8]' },
  analyzing: { label: 'Анализ', className: 'text-[#2563EB] dark:text-[#60A5FA]' },
  planned: { label: 'Спланирована', className: 'text-[#2563EB] dark:text-[#60A5FA]' },
  queued: { label: 'В очереди', className: 'text-[#D97706] dark:text-[#FBBF24]' },
  running: { label: 'Выполняется', className: 'text-[#2563EB] dark:text-[#60A5FA]' },
  awaiting_approval: {
    label: 'Ждёт подтверждения',
    className: 'text-[#B45309] dark:text-[#FCD34D]',
  },
  completed: { label: 'Завершена', className: 'text-[#15803D] dark:text-[#4ADE80]' },
  completed_partial: {
    label: 'Частично (ждёт внешний ИИ)',
    className: 'text-[#1D4ED8] dark:text-[#60A5FA]',
  },
  failed: { label: 'Ошибка', className: 'text-[#B91C1C] dark:text-[#F87171]' },
  cancelled: { label: 'Отменена', className: 'text-[#64748B] dark:text-[#94A3B8]' },
};

const SUBTASK_STATUS_LABELS: Record<AICoreSubtaskStatus, string> = {
  pending: 'Ожидает',
  queued: 'В очереди',
  running: 'Выполняется',
  awaiting_approval: 'Ждёт подтверждения',
  completed: 'Готово',
  skipped: 'Пропущено',
  external_ai_required: 'Нужен внешний ИИ',
  failed: 'Ошибка',
  cancelled: 'Отменено',
};

const EXAMPLE_PROMPTS = [
  {
    label: 'План разработки',
    prompt: 'Составь план запуска новой функции с проверкой безопасности, тестами и этапами релиза.',
  },
  {
    label: 'Архитектура / код',
    prompt: 'Напиши архитектуру API и модуля обработки очередей на TypeScript и PostgreSQL.',
  },
  {
    label: 'Проверка подтверждения',
    prompt: 'Удалить старые таблицы в production базе данных и очистить кэш пользователей.',
  },
];

function SubtaskIcon({ status }: { status: AICoreSubtaskStatus }) {
  if (status === 'completed') {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#4ADE80]" />;
  }
  if (status === 'awaiting_approval') {
    return <ShieldAlert className="h-4 w-4 shrink-0 text-[#B45309] dark:text-[#FCD34D]" />;
  }
  if (status === 'external_ai_required') {
    return <Sparkles className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />;
  }
  if (status === 'failed') {
    return <XCircle className="h-4 w-4 shrink-0 text-[#B91C1C] dark:text-[#F87171]" />;
  }
  if (status === 'cancelled' || status === 'skipped') {
    return <Ban className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />;
  }
  return <Clock className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />;
}

export function AICoreView({ conversations, isAdminOrOwner }: AICoreViewProps) {
  const [tasks, setTasks] = useState<AICoreTaskSummaryDTO[]>([]);
  const [selectedTask, setSelectedTask] = useState<AICoreTaskDetailDTO | null>(null);
  const [prompt, setPrompt] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [scopeAll, setScopeAll] = useState(false);
  const [approvalNote, setApprovalNote] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const items = await fetchAICoreTasks({ scopeAll: isAdminOrOwner && scopeAll });
      setTasks(items);
      if (items.length > 0 && !selectedTask) {
        const detail = await fetchAICoreTaskDetail(items[0].id);
        setSelectedTask(detail);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить задачи AI Core.');
    } finally {
      setLoadingList(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdminOrOwner, scopeAll]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const selectTask = async (taskId: string) => {
    setError(null);
    try {
      const detail = await fetchAICoreTaskDetail(taskId);
      setSelectedTask(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить детали задачи.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed) return;

    setSubmitting(true);
    setError(null);
    try {
      const created = await createAICoreTask({
        prompt: trimmed,
        conversationId: conversationId || undefined,
        executeImmediately: true,
      });
      setPrompt('');
      setSelectedTask(created);
      const refreshed = await fetchAICoreTasks({ scopeAll: isAdminOrOwner && scopeAll });
      setTasks(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать задачу.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!selectedTask) return;
    setActing(true);
    setError(null);
    try {
      const updated = await cancelAICoreTask(selectedTask.id);
      setSelectedTask(updated);
      const refreshed = await fetchAICoreTasks({ scopeAll: isAdminOrOwner && scopeAll });
      setTasks(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отменить задачу.');
    } finally {
      setActing(false);
    }
  };

  const handleApproval = async (approvalId: string, decision: 'approve' | 'reject') => {
    if (!selectedTask) return;
    setActing(true);
    setError(null);
    try {
      const updated = await decideAICoreApproval({
        taskId: selectedTask.id,
        approvalId,
        decision,
        note: approvalNote.trim() || undefined,
      });
      setApprovalNote('');
      setSelectedTask(updated);
      const refreshed = await fetchAICoreTasks({ scopeAll: isAdminOrOwner && scopeAll });
      setTasks(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить решение.');
    } finally {
      setActing(false);
    }
  };

  const pendingApproval = selectedTask?.approvals.find((a) => a.status === 'pending') ?? null;
  const canCancel =
    selectedTask !== null &&
    selectedTask.status !== 'completed' &&
    selectedTask.status !== 'completed_partial' &&
    selectedTask.status !== 'failed' &&
    selectedTask.status !== 'cancelled';

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F8FAFC] dark:bg-[#0B0F17]">
      <div className="shrink-0 border-b border-[#E2E8F0] bg-white px-4 py-4 sm:px-6 dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="mx-auto max-w-6xl space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-lg font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                XQELON Own AI Core — Координатор задач
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[#64748B] dark:text-[#94A3B8]">
                Этап 3: детерминированный анализ, DAG-планирование, checkpoint и подтверждение человека.
                Собственная LLM не обучена, платные внешние API не вызываются.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {isAdminOrOwner && (
                <button
                  type="button"
                  onClick={() => setScopeAll((prev) => !prev)}
                  className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                    scopeAll
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E293B] dark:text-[#93C5FD]'
                      : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#CBD5E1]'
                  }`}
                >
                  {scopeAll ? 'Все задачи (ADMIN)' : 'Только мои'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadTasks()}
                disabled={loadingList}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:hover:bg-[#182235]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                Обновить
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row">
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Опишите задачу для анализа, планирования и безопасного выполнения..."
                aria-label="Текст задачи для AI Core"
                className="min-w-0 flex-1 resize-none rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
              />
              <div className="flex shrink-0 flex-col gap-2 sm:w-52">
                <select
                  value={conversationId}
                  onChange={(e) => setConversationId(e.target.value)}
                  aria-label="Контекст диалога"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-[12px] text-[#334155] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#CBD5E1]"
                >
                  <option value="">Без контекста диалога</option>
                  {conversations.map((conv) => (
                    <option key={conv.id} value={conv.id}>
                      {conv.title}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={submitting || !prompt.trim()}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
                >
                  <Play className="h-3.5 w-3.5" />
                  {submitting ? 'Выполняем...' : 'Создать задачу'}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="text-[#64748B] dark:text-[#94A3B8]">Примеры:</span>
              {EXAMPLE_PROMPTS.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => setPrompt(ex.prompt)}
                  className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[#334155] transition-colors hover:border-[#2563EB] hover:text-[#2563EB] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#CBD5E1] dark:hover:border-[#3B82F6] dark:hover:text-[#93C5FD]"
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </form>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Task List */}
          <div className="space-y-2 lg:col-span-4">
            <h2 className="text-[12px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-[#94A3B8]">
              История задач ({tasks.length})
            </h2>
            <div className="space-y-2">
              {loadingList && tasks.length === 0 ? (
                <div className="h-24 rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]" />
              ) : tasks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-5 text-center text-[13px] text-[#64748B] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
                  Задач пока нет. Отправьте запрос выше, чтобы построить план выполнения.
                </div>
              ) : (
                tasks.map((task) => {
                  const isActive = selectedTask?.id === task.id;
                  const meta = STATUS_META[task.status];
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => void selectTask(task.id)}
                      className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                        isActive
                          ? 'border-[#2563EB] bg-[#EFF6FF]/60 dark:border-[#3B82F6] dark:bg-[#182235]'
                          : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] dark:border-[#1F2937] dark:bg-[#111827] dark:hover:bg-[#182235]/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-2 text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {task.title}
                        </p>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                        <span className={`font-medium ${meta.className}`}>{meta.label}</span>
                        <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">
                          {task.complexity} ({task.complexityScore})
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Selected Task Detail */}
          <div className="space-y-4 lg:col-span-8">
            {!selectedTask ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center dark:border-[#334155] dark:bg-[#111827]">
                <Layers className="h-7 w-7 text-[#94A3B8]" />
                <p className="mt-2 text-[14px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  Выберите задачу для просмотра плана и результатов
                </p>
              </div>
            ) : (
              <>
                {/* Header & Analysis Summary */}
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className={`text-[12px] font-semibold ${STATUS_META[selectedTask.status].className}`}>
                        {STATUS_META[selectedTask.status].label}
                      </p>
                      <h2 className="mt-0.5 font-display text-[17px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedTask.title}
                      </h2>
                      <p className="mt-2 whitespace-pre-wrap text-[13px] text-[#334155] dark:text-[#CBD5E1]">
                        {selectedTask.prompt}
                      </p>
                    </div>
                    {canCancel && (
                      <button
                        type="button"
                        onClick={() => void handleCancel()}
                        disabled={acting}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[12px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Отменить задачу
                      </button>
                    )}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#E2E8F0] pt-4 text-[12px] sm:grid-cols-4 dark:border-[#1F2937]">
                    <div>
                      <p className="text-[#64748B] dark:text-[#94A3B8]">Намерение</p>
                      <p className="mt-0.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedTask.analysis.intentLabel}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B] dark:text-[#94A3B8]">Сложность</p>
                      <p className="mt-0.5 font-mono font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedTask.complexity} ({selectedTask.complexityScore}/100)
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B] dark:text-[#94A3B8]">Уровень риска</p>
                      <p className="mt-0.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedTask.riskLevel}
                        {selectedTask.requiresHumanApproval ? ' (нужен контроль)' : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#64748B] dark:text-[#94A3B8]">Внешние AI</p>
                      <p className="mt-0.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedTask.requiresExternalAi ? 'Потребуются (этап 4)' : 'Не требуются'}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Human Approval Gate */}
                {pendingApproval && (
                  <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800/70 dark:bg-amber-950/35">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div>
                          <h3 className="text-[14px] font-semibold text-amber-900 dark:text-amber-200">
                            Требуется подтверждение пользователя (Human Approval)
                          </h3>
                          <p className="mt-1 text-[13px] text-amber-800 dark:text-amber-300">
                            {pendingApproval.reason}
                          </p>
                          <p className="mt-1 font-mono text-[11.5px] text-amber-700 dark:text-amber-400">
                            Риск: {pendingApproval.riskLevel} · Категории:{' '}
                            {pendingApproval.riskCategories.join(', ') || 'policy'}
                          </p>
                        </div>
                        <input
                          type="text"
                          value={approvalNote}
                          onChange={(e) => setApprovalNote(e.target.value)}
                          placeholder="Комментарий к решению (необязательно)..."
                          className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-[13px] text-[#0F172A] focus:border-amber-500 focus:outline-none dark:border-amber-800 dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleApproval(pendingApproval.id, 'approve')}
                            disabled={acting}
                            className="rounded-lg bg-[#15803D] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#166534] disabled:opacity-50"
                          >
                            Подтвердить продолжение
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleApproval(pendingApproval.id, 'reject')}
                            disabled={acting}
                            className="rounded-lg border border-red-300 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:bg-[#0B0F17] dark:text-red-300"
                          >
                            Отклонить действие
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {/* Execution Plan & Subtasks */}
                {selectedTask.plan && (
                  <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        План выполнения ({selectedTask.plan.subtasks.length} шагов)
                      </h3>
                      <span className="font-mono text-[11.5px] text-[#64748B] dark:text-[#94A3B8]">
                        {selectedTask.plan.strategy} · волн: {selectedTask.plan.waves.length}
                      </span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[#64748B] dark:text-[#94A3B8]">
                      {selectedTask.plan.summary}
                    </p>

                    <div className="mt-3 divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#1F2937]">
                      {selectedTask.plan.subtasks.map((step) => (
                        <div key={step.id} className="flex items-start gap-3 py-3">
                          <div className="mt-0.5">
                            <SubtaskIcon status={step.status} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                                {step.orderIndex + 1}. {step.title}
                              </p>
                              <span className="text-[11.5px] font-medium text-[#475569] dark:text-[#94A3B8]">
                                {SUBTASK_STATUS_LABELS[step.status]}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                              {step.description}
                            </p>
                            <p className="mt-1 font-mono text-[11px] text-[#64748B] dark:text-[#64748B]">
                              исполнитель: {step.executorKind} · попытки: {step.attemptCount}/{step.maxRetries + 1}
                              {step.dependsOn.length > 0 ? ` · зависит от: ${step.dependsOn.join(', ')}` : ''}
                            </p>
                            {step.errorMessage && (
                              <p className="mt-1 text-[12px] text-red-600 dark:text-red-400">
                                {step.errorMessage}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Result & Verification */}
                {selectedTask.result && (
                  <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                    <h3 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                      Результат и проверка целостности
                    </h3>
                    <p className="mt-1.5 text-[13px] text-[#334155] dark:text-[#CBD5E1]">
                      {selectedTask.result.summary}
                    </p>
                    <p className="mt-2 rounded-lg bg-[#F1F5F9] px-3 py-2 text-[12px] text-[#475569] dark:bg-[#0B0F17] dark:text-[#94A3B8]">
                      {selectedTask.result.disclaimer}
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {selectedTask.result.verification.checks.map((chk) => (
                        <div
                          key={chk.name}
                          className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] p-2.5 text-[12px] dark:border-[#1F2937]"
                        >
                          {chk.passed ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#15803D] dark:text-[#4ADE80]" />
                          ) : (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B91C1C] dark:text-[#F87171]" />
                          )}
                          <div>
                            <p className="font-mono text-[11px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                              {chk.name}
                            </p>
                            <p className="text-[#64748B] dark:text-[#94A3B8]">{chk.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Checkpoints & Events */}
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <h3 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                    Checkpoints ({selectedTask.checkpoints.length}) и события ({selectedTask.events.length})
                  </h3>
                  <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto pr-1 text-[12px]">
                    {selectedTask.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] pb-1.5 dark:border-[#1F2937]"
                      >
                        <span className="text-[#334155] dark:text-[#CBD5E1]">{ev.message}</span>
                        <span className="shrink-0 font-mono text-[10.5px] text-[#64748B] dark:text-[#94A3B8]">
                          {ev.eventType}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
