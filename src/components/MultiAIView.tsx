import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  Loader2,
  Network,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AICoreTaskSummaryDTO } from '../../shared/ai-core-types.ts';
import type { ModelCapability } from '../../shared/model-router-types.ts';
import type {
  MultiAIConflictStatus,
  MultiAIRunDetailDTO,
  MultiAIRunStatus,
  MultiAIRunSummaryDTO,
} from '../../shared/multi-ai-types.ts';
import {
  cancelMultiAIRun,
  createMultiAIRun,
  fetchAICoreTasks,
  fetchMultiAIRunDetail,
  fetchMultiAIRuns,
  resolveMultiAIConflict,
} from '../lib/api.ts';

interface MultiAIViewProps {
  isAdminOrOwner: boolean;
}

const CAPABILITY_OPTIONS: Array<{ id: ModelCapability; label: string }> = [
  { id: 'text', label: 'Текст' },
  { id: 'analysis', label: 'Анализ' },
  { id: 'coding', label: 'Код' },
  { id: 'documents', label: 'Документы' },
];

const MODEL_FAILURE_OPTIONS = [
  { id: '', label: 'Без симуляции сбоя' },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
  { id: 'openai-responses-general', label: 'openai-responses-general' },
  { id: 'anthropic-messages-general', label: 'anthropic-messages-general' },
];

function getRunStatusMeta(status: MultiAIRunStatus): { label: string; className: string } {
  switch (status) {
    case 'completed':
      return {
        label: 'Завершено',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60',
      };
    case 'completed_with_conflicts':
      return {
        label: 'Есть конфликты',
        className: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60',
      };
    case 'completed_partial':
      return {
        label: 'Частично',
        className: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60',
      };
    case 'failed':
      return {
        label: 'Ошибка',
        className: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/60',
      };
    case 'cancelled':
      return {
        label: 'Отменено',
        className: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700',
      };
    default:
      return {
        label: status,
        className: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900/60',
      };
  }
}

export function MultiAIView({ isAdminOrOwner }: MultiAIViewProps) {
  const [runs, setRuns] = useState<MultiAIRunSummaryDTO[]>([]);
  const [selectedRun, setSelectedRun] = useState<MultiAIRunDetailDTO | null>(null);
  const [aiTasks, setAiTasks] = useState<AICoreTaskSummaryDTO[]>([]);
  const [scopeAll, setScopeAll] = useState(false);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Launch form state
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sourceAiTaskId, setSourceAiTaskId] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [timeoutMs, setTimeoutMs] = useState(10000);
  const [maxRetries, setMaxRetries] = useState(1);
  const [capabilities, setCapabilities] = useState<ModelCapability[]>(['text', 'analysis']);
  const [includeDemoContradiction, setIncludeDemoContradiction] = useState(false);
  const [simulateFailureOnModelId, setSimulateFailureOnModelId] = useState('');
  const [simulateFailureMode, setSimulateFailureMode] = useState<
    'unavailable' | 'timeout' | 'error' | 'rate_limit'
  >('unavailable');

  // Conflict resolution drafts keyed by conflictId
  const [conflictNotes, setConflictNotes] = useState<Record<string, string>>({});
  const [conflictStatuses, setConflictStatuses] = useState<Record<string, MultiAIConflictStatus>>({});
  const [resolvingConflictId, setResolvingConflictId] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const items = await fetchMultiAIRuns({ scopeAll: isAdminOrOwner && scopeAll, limit: 40 });
      setRuns(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить запуски Multi-AI.');
    } finally {
      setLoadingList(false);
    }
  }, [isAdminOrOwner, scopeAll]);

  const loadRunDetail = useCallback(async (runId: string) => {
    setLoadingDetail(true);
    setError(null);
    try {
      const detail = await fetchMultiAIRunDetail(runId);
      setSelectedRun(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить детали запуска.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    fetchAICoreTasks()
      .then((tasks) => setAiTasks(tasks.slice(0, 20)))
      .catch(() => {
        // Optional link dropdown; ignore if unavailable.
      });
  }, []);

  const toggleCapability = (cap: ModelCapability) => {
    setCapabilities((prev) =>
      prev.includes(cap) ? (prev.length > 1 ? prev.filter((c) => c !== cap) : prev) : [...prev, cap],
    );
  };

  const handleCreateRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed) {
      setError('Введите текст задачи для коллективного разбора.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await createMultiAIRun({
        prompt: trimmed,
        title: title.trim() || undefined,
        sourceAiTaskId: sourceAiTaskId || null,
        maxConcurrency,
        timeoutMs,
        maxRetries,
        requiredCapabilities: capabilities,
        includeDemoContradiction,
        simulateFailureOnModelId: simulateFailureOnModelId || null,
        simulateFailureMode: simulateFailureOnModelId ? simulateFailureMode : undefined,
      });
      setSelectedRun(created);
      setTitle('');
      setPrompt('');
      await loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось запустить Multi-AI задачу.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelRun = async (runId: string) => {
    setCancelling(true);
    setError(null);
    try {
      const updated = await cancelMultiAIRun(runId);
      setSelectedRun(updated);
      await loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отменить задачу.');
    } finally {
      setCancelling(false);
    }
  };

  const handleResolveConflict = async (runId: string, conflictId: string) => {
    const note = (conflictNotes[conflictId] ?? '').trim();
    if (!note) {
      setError('Укажите комментарий решения конфликта.');
      return;
    }
    const status = conflictStatuses[conflictId] ?? 'resolved';
    setResolvingConflictId(conflictId);
    setError(null);
    try {
      const updated = await resolveMultiAIConflict({ runId, conflictId, status, note });
      setSelectedRun(updated);
      setConflictNotes((prev) => ({ ...prev, [conflictId]: '' }));
      await loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить статус конфликта.');
    } finally {
      setResolvingConflictId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header & Honest Stage 5 Banner */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-5 dark:border-[#1F2937]">
          <div>
            <div className="flex items-center gap-2.5">
              <Network className="h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
              <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-[#F1F5F9]">
                Multi-AI System
              </h1>
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
                MOCK_DRY_RUN
              </span>
            </div>
            <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Коллективная оркестрация нескольких участников через единый{' '}
              <span className="font-mono text-[#0F172A] dark:text-[#E2E8F0]">
                IntelligentModelRouter
              </span>
              . Все внешние вызовы работают строго в безопасном режиме симуляции (
              <span className="font-mono">forceMockMode=true</span>, 0 платных вызовов). Совпадение ответов
              моделей не считается доказанной истиной — результаты проходят независимую проверку.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadRuns()}
            disabled={loadingList}
            className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-50 dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:hover:bg-[#182235]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Обновить
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {/* Launch Form */}
        <form
          onSubmit={(e) => void handleCreateRun(e)}
          className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              Запуск коллективной задачи
            </h2>
            <span className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">
              Основной чат не подключён к AI Core — запуск выполняется изолированно
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Название (необязательно)
              </label>
              <input
                type="text"
                value={title}
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Например: Аудит архитектуры API"
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Связать с задачей AI Core (необязательно)
              </label>
              <select
                value={sourceAiTaskId}
                onChange={(e) => setSourceAiTaskId(e.target.value)}
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              >
                <option value="">Без привязки к задаче AI Core</option>
                {aiTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
              Постановка задачи
            </label>
            <textarea
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Опишите задачу, например: Проверь архитектуру безопасности REST API и сначала оцени риски, потом сравни варианты..."
              className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Параллельность (1–4)
              </label>
              <input
                type="number"
                min={1}
                max={4}
                value={maxConcurrency}
                onChange={(e) => setMaxConcurrency(Math.max(1, Math.min(4, Number(e.target.value) || 1)))}
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Таймаут (мс)
              </label>
              <input
                type="number"
                min={500}
                max={60000}
                step={500}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Math.max(500, Math.min(60000, Number(e.target.value) || 10000)))}
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Повторы (0–2)
              </label>
              <input
                type="number"
                min={0}
                max={2}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Симуляция сбоя (fallback)
              </label>
              <select
                value={simulateFailureOnModelId}
                onChange={(e) => setSimulateFailureOnModelId(e.target.value)}
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              >
                {MODEL_FAILURE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                Тип сбоя
              </label>
              <select
                value={simulateFailureMode}
                disabled={!simulateFailureOnModelId}
                onChange={(e) =>
                  setSimulateFailureMode(
                    e.target.value as 'unavailable' | 'timeout' | 'error' | 'rate_limit',
                  )
                }
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] disabled:opacity-50 focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              >
                <option value="unavailable">unavailable</option>
                <option value="timeout">timeout</option>
                <option value="error">error</option>
                <option value="rate_limit">rate_limit</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-medium text-[#475569] dark:text-[#CBD5E1]">
                  Требования:
                </span>
                {CAPABILITY_OPTIONS.map((cap) => {
                  const active = capabilities.includes(cap.id);
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      onClick={() => toggleCapability(cap.id)}
                      className={`rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                        active
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-blue-950/50 dark:text-blue-300'
                          : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#94A3B8]'
                      }`}
                    >
                      {cap.label}
                    </button>
                  );
                })}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[#475569] dark:text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={includeDemoContradiction}
                  onChange={(e) => setIncludeDemoContradiction(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                />
                Добавить демо-противоречие (проверка конфликтов)
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Запустить Multi-AI (mock)
            </button>
          </div>
        </form>

        {/* Runs List + Detail Layout */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Runs list */}
          <div className="space-y-3 lg:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                История запусков ({runs.length})
              </h2>
              {isAdminOrOwner && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                  <input
                    type="checkbox"
                    checked={scopeAll}
                    onChange={(e) => setScopeAll(e.target.checked)}
                    className="h-3.5 w-3.5 rounded"
                  />
                  Все пользователи
                </label>
              )}
            </div>

            {loadingList ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-20 rounded-xl bg-[#E2E8F0]/60 dark:bg-[#111827]" />
                ))}
              </div>
            ) : runs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-6 text-center text-[13px] text-[#64748B] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
                Запусков Multi-AI пока нет. Запустите коллективную задачу выше.
              </div>
            ) : (
              <div className="space-y-2">
                {runs.map((run) => {
                  const statusMeta = getRunStatusMeta(run.status);
                  const active = selectedRun?.id === run.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => void loadRunDetail(run.id)}
                      className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                        active
                          ? 'border-[#2563EB] bg-[#EFF6FF]/60 dark:border-[#3B82F6] dark:bg-blue-950/25'
                          : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] dark:border-[#1F2937] dark:bg-[#111827] dark:hover:bg-[#182235]/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-1 text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {run.title}
                        </p>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                        {run.prompt}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                        <span>{run.strategy}</span>
                        <span>• c={run.maxConcurrency}</span>
                        <span>• mock</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected run details */}
          <div className="space-y-5 lg:col-span-8">
            {loadingDetail ? (
              <div className="flex h-64 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
                <Loader2 className="h-6 w-6 animate-spin text-[#2563EB]" />
              </div>
            ) : !selectedRun ? (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center text-[13px] text-[#64748B] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
                Выберите запуск Multi-AI слева или создайте новый, чтобы увидеть участников, подзадачи,
                сравнение, независимую верификацию, конфликты и синтез.
              </div>
            ) : (
              <>
                {/* Run Summary Card */}
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-[17px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                          {selectedRun.title}
                        </h3>
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${getRunStatusMeta(selectedRun.status).className}`}
                        >
                          {getRunStatusMeta(selectedRun.status).label}
                        </span>
                        <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
                          {selectedRun.executionMode}
                        </span>
                      </div>
                      <p className="mt-2 text-[13px] text-[#334155] dark:text-[#CBD5E1]">
                        {selectedRun.prompt}
                      </p>
                      <p className="mt-2 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                        <span className="font-medium text-[#0F172A] dark:text-[#E2E8F0]">
                          Решение координатора:
                        </span>{' '}
                        {selectedRun.collectiveReason}
                      </p>
                    </div>
                    {selectedRun.status !== 'cancelled' &&
                      selectedRun.status !== 'completed' &&
                      selectedRun.status !== 'completed_with_conflicts' &&
                      selectedRun.status !== 'completed_partial' &&
                      selectedRun.status !== 'failed' && (
                        <button
                          type="button"
                          onClick={() => void handleCancelRun(selectedRun.id)}
                          disabled={cancelling}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[12px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Отменить
                        </button>
                      )}
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#E2E8F0] pt-3 text-[12px] sm:grid-cols-4 dark:border-[#1F2937]">
                    <div>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">Стратегия</span>
                      <p className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">{selectedRun.strategy}</p>
                    </div>
                    <div>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">Concurrency</span>
                      <p className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                        max={selectedRun.maxConcurrency}
                      </p>
                    </div>
                    <div>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">Таймаут / Ретраи</span>
                      <p className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedRun.timeoutMs}мс / {selectedRun.maxRetries}
                      </p>
                    </div>
                    <div>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">Коллективная работа</span>
                      <p className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {selectedRun.collectiveRequired ? 'Рекомендована' : 'По запросу'}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Synthesis */}
                {selectedRun.synthesis && (
                  <section className="rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF]/40 p-5 dark:border-[#3B82F6]/30 dark:bg-blue-950/20">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <GitMerge className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
                        <h4 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                          Синтез результатов
                        </h4>
                      </div>
                      <span className="rounded border border-blue-200 bg-white px-2 py-0.5 font-mono text-[10px] text-blue-700 dark:border-blue-900/60 dark:bg-[#0B0F17] dark:text-blue-300">
                        MOCK • дедуплицировано: {selectedRun.synthesis.deduplicatedCount}
                      </span>
                    </div>
                    <p className="mt-2 text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                      {selectedRun.synthesis.summary}
                    </p>
                    {selectedRun.synthesis.combinedPoints.length > 0 && (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-[#334155] dark:text-[#CBD5E1]">
                        {selectedRun.synthesis.combinedPoints.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    )}
                    {selectedRun.synthesis.uncertainties.length > 0 && (
                      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                        <p className="font-medium">Неопределённости и ограничения:</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {selectedRun.synthesis.uncertainties.map((u, i) => (
                            <li key={i}>{u}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <p className="mt-3 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {selectedRun.synthesis.honestDisclaimer}
                    </p>
                  </section>
                )}

                {/* Conflicts & Resolution */}
                {selectedRun.conflicts.length > 0 && (
                  <section className="space-y-3 rounded-xl border border-amber-200 bg-white p-5 dark:border-amber-900/60 dark:bg-[#111827]">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <h4 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        Обнаруженные противоречия и разрешение ({selectedRun.conflicts.length})
                      </h4>
                    </div>
                    <div className="space-y-4">
                      {selectedRun.conflicts.map((conflict) => (
                        <div
                          key={conflict.id}
                          className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#1F2937] dark:bg-[#0B0F17]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[13px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                              {conflict.topic}
                            </p>
                            <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                              {conflict.status} • {conflict.severity}
                            </span>
                          </div>
                          <div className="mt-2 space-y-1.5">
                            {conflict.claims.map((claim, idx) => (
                              <div
                                key={idx}
                                className="rounded border border-[#E2E8F0] bg-white px-3 py-2 text-[12px] dark:border-[#1F2937] dark:bg-[#111827]"
                              >
                                <span className="font-mono font-medium text-[#2563EB] dark:text-[#60A5FA]">
                                  {claim.modelId}:
                                </span>{' '}
                                <span className="text-[#334155] dark:text-[#CBD5E1]">{claim.statement}</span>
                              </div>
                            ))}
                          </div>
                          <p className="mt-2 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                            Недостающие данные: {conflict.missingData}
                          </p>

                          {/* Resolution controls */}
                          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                            <select
                              value={conflictStatuses[conflict.id] ?? 'resolved'}
                              onChange={(e) =>
                                setConflictStatuses((prev) => ({
                                  ...prev,
                                  [conflict.id]: e.target.value as MultiAIConflictStatus,
                                }))
                              }
                              className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[12px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]"
                            >
                              <option value="resolved">resolved</option>
                              <option value="needs_verification">needs_verification</option>
                              <option value="escalated_to_user">escalated_to_user</option>
                              <option value="open">open</option>
                            </select>
                            <input
                              type="text"
                              value={conflictNotes[conflict.id] ?? ''}
                              onChange={(e) =>
                                setConflictNotes((prev) => ({ ...prev, [conflict.id]: e.target.value }))
                              }
                              placeholder="Комментарий решения..."
                              className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]"
                            />
                            <button
                              type="button"
                              disabled={resolvingConflictId === conflict.id}
                              onClick={() => void handleResolveConflict(selectedRun.id, conflict.id)}
                              className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
                            >
                              Сохранить решение
                            </button>
                          </div>

                          {conflict.history.length > 0 && (
                            <div className="mt-3 border-t border-[#E2E8F0] pt-2 dark:border-[#1F2937]">
                              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                                История решений:
                              </p>
                              <ul className="mt-1 space-y-1 text-[11px] text-[#475569] dark:text-[#CBD5E1]">
                                {conflict.history.map((h, i) => (
                                  <li key={i}>
                                    <span className="font-mono">{new Date(h.at).toLocaleTimeString()}</span> •{' '}
                                    <span className="font-mono font-medium">{h.status}</span> — {h.note}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Subtasks & Participants */}
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <h4 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                    Подзадачи и участники ({selectedRun.subtasks.length})
                  </h4>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                          <th className="py-2 pr-3 font-medium">Подзадача</th>
                          <th className="py-2 pr-3 font-medium">Зависимости</th>
                          <th className="py-2 pr-3 font-medium">Модель (router)</th>
                          <th className="py-2 pr-3 font-medium">Попытки</th>
                          <th className="py-2 font-medium">Статус</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                        {selectedRun.subtasks.map((sub) => {
                          const participant = selectedRun.participants.find((p) => p.subtaskId === sub.id);
                          return (
                            <tr key={sub.id}>
                              <td className="py-2.5 pr-3">
                                <p className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">{sub.title}</p>
                                <p className="font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                                  {sub.stepKey}
                                </p>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                                {sub.dependsOn.length > 0 ? sub.dependsOn.join(', ') : '—'}
                              </td>
                              <td className="py-2.5 pr-3">
                                {participant ? (
                                  <div>
                                    <p className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                                      {participant.modelId}
                                    </p>
                                    <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                                      {participant.roleLabel}
                                      {participant.fallbackUsed ? ' • fallback' : ''}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-[#94A3B8]">—</span>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[#475569] dark:text-[#CBD5E1]">
                                {sub.attemptCount}/{sub.maxRetries + 1}
                              </td>
                              <td className="py-2.5 font-mono">{sub.status}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Independent Model Results */}
                <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <h4 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                    Независимые ответы участников ({selectedRun.results.length})
                  </h4>
                  <div className="space-y-3">
                    {selectedRun.results.map((res) => (
                      <div
                        key={res.id}
                        className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-[#1F2937] dark:bg-[#0B0F17]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[12px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                              {res.modelId}
                            </span>
                            <span className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                              ({res.providerId})
                            </span>
                            <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
                              {res.isMock ? 'MOCK' : 'LIVE'}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            {res.latencyMs ?? 0}мс • ${res.estimatedCostUsd.toFixed(4)}
                          </span>
                        </div>
                        <p className="mt-2 text-[13px] leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                          {res.content}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Comparison & Verification */}
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  {selectedRun.comparison && (
                    <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                      <h4 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        Сравнение ответов
                      </h4>
                      <div className="mt-3 space-y-2 text-[12px] text-[#334155] dark:text-[#CBD5E1]">
                        <p>
                          Совпадений:{' '}
                          <span className="font-mono font-semibold">
                            {selectedRun.comparison.matchingClaims.length}
                          </span>
                        </p>
                        <p>
                          Противоречий:{' '}
                          <span className="font-mono font-semibold">
                            {selectedRun.comparison.contradictions.length}
                          </span>
                        </p>
                        <p>
                          Неполных ответов:{' '}
                          <span className="font-mono font-semibold">
                            {selectedRun.comparison.incompleteResults.length}
                          </span>
                        </p>
                        {selectedRun.comparison.missingParts.length > 0 && (
                          <div className="pt-1">
                            <p className="font-medium">Отсутствующие части:</p>
                            <ul className="list-disc pl-4">
                              {selectedRun.comparison.missingParts.map((part, i) => (
                                <li key={i}>{part}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        <p className="pt-2 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {selectedRun.comparison.honestDisclaimer}
                        </p>
                      </div>
                    </section>
                  )}

                  <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
                      <h4 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        Независимая верификация ({selectedRun.verifications.length})
                      </h4>
                    </div>
                    <div className="mt-3 space-y-2.5 text-[12px]">
                      {selectedRun.verifications.map((v) => (
                        <div
                          key={v.id}
                          className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-[#1F2937] dark:bg-[#0B0F17]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                              {v.passed ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                              )}
                              {v.resultId ? 'Проверка ответа' : 'Итоговая проверка запуска'}
                            </span>
                            <span className="font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                              {v.passed ? 'PASS' : 'NEEDS_REVIEW'}
                            </span>
                          </div>
                          {v.rejectionReasons.length > 0 && (
                            <ul className="mt-1.5 list-disc pl-4 text-amber-800 dark:text-amber-300">
                              {v.rejectionReasons.map((r, i) => (
                                <li key={i}>{r}</li>
                              ))}
                            </ul>
                          )}
                          <p className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            {v.consensusWarning}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>

                {/* Events */}
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <h4 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                    Журнал выполнения ({selectedRun.events.length})
                  </h4>
                  <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto font-mono text-[11px]">
                    {selectedRun.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-wrap items-baseline gap-2 border-b border-[#F1F5F9] py-1 dark:border-[#1F2937]/60"
                      >
                        <span className="text-[#94A3B8]">
                          {new Date(ev.createdAt).toLocaleTimeString()}
                        </span>
                        <span className="font-medium text-[#2563EB] dark:text-[#60A5FA]">
                          {ev.eventType}
                        </span>
                        <span className="text-[#334155] dark:text-[#CBD5E1]">{ev.message}</span>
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
