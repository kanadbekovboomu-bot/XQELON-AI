import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type {
  ModelCapability,
  ModelRouterOverviewDTO,
  ProviderConfigDTO,
  RoutingAuditEntryDTO,
  RoutingPolicyDTO,
  SimulatedRouteResponseDTO,
  UsageSummaryDTO,
} from '../../shared/model-router-types.ts';
import {
  fetchModelRouterAudit,
  fetchModelRouterOverview,
  fetchModelRouterPolicy,
  fetchModelRouterUsage,
  simulateModelRoute,
  updateModelProviderConfig,
  updateModelRouterPolicy,
} from '../lib/api.ts';

interface ModelRouterViewProps {
  isAdminOrOwner: boolean;
}

const COMPLEXITY_OPTIONS: Array<{ id: 'simple' | 'moderate' | 'complex' | 'critical'; label: string }> = [
  { id: 'simple', label: 'Простая' },
  { id: 'moderate', label: 'Средняя' },
  { id: 'complex', label: 'Сложная' },
  { id: 'critical', label: 'Критическая' },
];

const FAILURE_MODES: Array<{ id: 'unavailable' | 'timeout' | 'error' | 'rate_limit'; label: string }> = [
  { id: 'unavailable', label: 'Провайдер недоступен' },
  { id: 'timeout', label: 'Таймаут' },
  { id: 'error', label: 'Ошибка API' },
  { id: 'rate_limit', label: 'Превышен лимит (429)' },
];

function formatUsd(value: number): string {
  return `$${value.toFixed(value > 0 && value < 0.01 ? 5 : 4)}`;
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function ModelRouterView({ isAdminOrOwner }: ModelRouterViewProps) {
  const [overview, setOverview] = useState<ModelRouterOverviewDTO | null>(null);
  const [policy, setPolicy] = useState<RoutingPolicyDTO | null>(null);
  const [usage, setUsage] = useState<UsageSummaryDTO | null>(null);
  const [audit, setAudit] = useState<RoutingAuditEntryDTO[]>([]);
  const [scopeAll, setScopeAll] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Policy form draft
  const [policyDraft, setPolicyDraft] = useState<Partial<RoutingPolicyDTO>>({});
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [updatingProviderId, setUpdatingProviderId] = useState<string | null>(null);

  // Simulator state
  const [simPrompt, setSimPrompt] = useState(
    'Проанализируй архитектуру модуля маршрутизации и предложи безопасный план fallback.',
  );
  const [simCaps, setSimCaps] = useState<ModelCapability[]>(['text', 'analysis']);
  const [simComplexity, setSimComplexity] = useState<'simple' | 'moderate' | 'complex' | 'critical'>(
    'moderate',
  );
  const [simPreferredModel, setSimPreferredModel] = useState<string>('');
  const [simFailModel, setSimFailModel] = useState<string>('');
  const [simFailMode, setSimFailMode] = useState<'unavailable' | 'timeout' | 'error' | 'rate_limit'>(
    'unavailable',
  );
  const [simSafeRetry, setSimSafeRetry] = useState(true);
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<SimulatedRouteResponseDTO | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const effectiveScopeAll = isAdminOrOwner && scopeAll;
      const [ov, pol, usg, aud] = await Promise.all([
        fetchModelRouterOverview(),
        fetchModelRouterPolicy(),
        fetchModelRouterUsage({ scopeAll: effectiveScopeAll }),
        fetchModelRouterAudit({ scopeAll: effectiveScopeAll, limit: 30 }),
      ]);
      setOverview(ov);
      setPolicy(pol);
      setPolicyDraft({
        preferredProviderId: pol.preferredProviderId,
        preferredModelId: pol.preferredModelId,
        fallbackModelIds: pol.fallbackModelIds,
        allowPaidCalls: pol.allowPaidCalls,
        allowMockMode: pol.allowMockMode,
        allowUnsafeRetry: pol.allowUnsafeRetry,
        maxRequestsPerHour: pol.maxRequestsPerHour,
        maxRequestsPerDay: pol.maxRequestsPerDay,
        maxCostUsdPerDay: pol.maxCostUsdPerDay,
        maxCostUsdPerMonth: pol.maxCostUsdPerMonth,
        timeoutMs: pol.timeoutMs,
        maxFallbacks: pol.maxFallbacks,
      });
      setUsage(usg);
      setAudit(aud);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось загрузить данные AI Model Router.',
      );
    } finally {
      setLoading(false);
    }
  }, [isAdminOrOwner, scopeAll]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const capabilityLabelMap = useMemo(() => {
    const map = new Map<ModelCapability, string>();
    for (const item of overview?.capabilityCatalog ?? []) {
      map.set(item.id, item.label);
    }
    return map;
  }, [overview]);

  const providerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of overview?.providers ?? []) {
      map.set(p.id, p.name);
    }
    return map;
  }, [overview]);

  const toggleProviderFlag = async (
    provider: ProviderConfigDTO,
    patch: { enabled?: boolean; allowPaidCalls?: boolean },
  ) => {
    if (!isAdminOrOwner) return;
    setUpdatingProviderId(provider.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateModelProviderConfig(provider.id, patch);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              providers: prev.providers.map((p) => (p.id === updated.id ? updated : p)),
            }
          : prev,
      );
      setNotice(`Настройки провайдера «${updated.name}» сохранены.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить провайдера.');
    } finally {
      setUpdatingProviderId(null);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateModelRouterPolicy({
        preferredProviderId: policyDraft.preferredProviderId ?? null,
        preferredModelId: policyDraft.preferredModelId ?? null,
        fallbackModelIds: policyDraft.fallbackModelIds ?? [],
        allowPaidCalls: Boolean(policyDraft.allowPaidCalls),
        allowMockMode: policyDraft.allowMockMode ?? true,
        allowUnsafeRetry: Boolean(policyDraft.allowUnsafeRetry),
        maxRequestsPerHour: Number(policyDraft.maxRequestsPerHour ?? 0),
        maxRequestsPerDay: Number(policyDraft.maxRequestsPerDay ?? 0),
        maxCostUsdPerDay: Number(policyDraft.maxCostUsdPerDay ?? 0),
        maxCostUsdPerMonth: Number(policyDraft.maxCostUsdPerMonth ?? 0),
        timeoutMs: Number(policyDraft.timeoutMs ?? 15000),
        maxFallbacks: Number(policyDraft.maxFallbacks ?? 2),
      });
      setPolicy(updated);
      setNotice('Политика маршрутизации и лимиты сохранены.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить политику маршрутизации.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const toggleFallbackModel = (modelId: string) => {
    const current = policyDraft.fallbackModelIds ?? [];
    if (current.includes(modelId)) {
      setPolicyDraft((prev) => ({
        ...prev,
        fallbackModelIds: current.filter((id) => id !== modelId),
      }));
      return;
    }
    if (current.length >= 5) return;
    setPolicyDraft((prev) => ({
      ...prev,
      fallbackModelIds: [...current, modelId],
    }));
  };

  const toggleSimCapability = (cap: ModelCapability) => {
    setSimCaps((prev) =>
      prev.includes(cap) ? (prev.length > 1 ? prev.filter((c) => c !== cap) : prev) : [...prev, cap],
    );
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimLoading(true);
    setSimError(null);
    setSimResult(null);
    try {
      const result = await simulateModelRoute({
        prompt: simPrompt,
        requiredCapabilities: simCaps,
        complexity: simComplexity,
        isSafeToRetry: simSafeRetry,
        preferredModelId: simPreferredModel || null,
        simulateFailureOnModelId: simFailModel || null,
        simulateFailureMode: simFailModel ? simFailMode : undefined,
      });
      setSimResult(result);
      const effectiveScopeAll = isAdminOrOwner && scopeAll;
      const [usg, aud] = await Promise.all([
        fetchModelRouterUsage({ scopeAll: effectiveScopeAll }),
        fetchModelRouterAudit({ scopeAll: effectiveScopeAll, limit: 30 }),
      ]);
      setUsage(usg);
      setAudit(aud);
    } catch (err) {
      setSimError(
        err instanceof Error ? err.message : 'Маршрутизация завершилась ошибкой.',
      );
    } finally {
      setSimLoading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-5xl space-y-8 pb-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-6 dark:border-[#1F2937]">
          <div>
            <div className="flex items-center gap-2.5">
              <Cpu className="h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
              <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-[#F1F5F9]">
                Модели и AI Model Router
              </h1>
            </div>
            <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Управление официальными провайдерами, реестром возможностей, правилами выбора одной модели,
              цепочками fallback и лимитами запросов/стоимости (этап 4).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:hover:bg-[#182235] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Обновить
          </button>
        </div>

        {/* Honest Stage 4 mock-only notice */}
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 text-[13px] leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold">
              Реальные вызовы платных внешних API отключены (mock-режим этапа 4)
            </p>
            <p className="text-[12.5px] opacity-90">
              {overview?.stageBoundaryNote ??
                'По умолчанию allowPaidCalls = false и внешние провайдеры выключены (enabled = false). Адаптеры работают только в безопасном mock dry-run режиме без передачи API-ключей на клиент. Параллельный опрос, сравнение и синтез нескольких ИИ относятся к этапу 5.'}
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            {notice}
          </div>
        )}

        {/* Usage metrics summary */}
        {usage && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                01. Учёт запросов и mock-стоимости
              </h2>
              {isAdminOrOwner && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[#475569] dark:text-[#CBD5E1]">
                  <input
                    type="checkbox"
                    checked={scopeAll}
                    onChange={(e) => setScopeAll(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  Показать данные всех пользователей
                </label>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4 rounded-xl border border-[#E2E8F0] bg-white p-4 sm:grid-cols-4 dark:border-[#1F2937] dark:bg-[#111827]">
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">За час / За день</p>
                <p className="mt-1 font-mono text-[16px] font-semibold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                  {usage.requestsLastHour} / {usage.requestsToday}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Оценка за день / месяц</p>
                <p className="mt-1 font-mono text-[16px] font-semibold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                  {formatUsd(usage.costTodayUsd)} / {formatUsd(usage.costThisMonthUsd)}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Токены (вход / выход)</p>
                <p className="mt-1 font-mono text-[16px] font-semibold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                  {usage.totalInputTokens} / {usage.totalOutputTokens}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Mock / Реальные API</p>
                <p className="mt-1 font-mono text-[16px] font-semibold text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
                  {usage.mockRequestsCount} / {usage.realRequestsCount}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Providers Table */}
        {overview && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                02. Официальные провайдеры ИИ
              </h2>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#15803D] dark:text-[#4ADE80]" />
                Ключи хранятся только в server env (на клиент не передаются)
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
              <table className="w-full min-w-[780px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                    <th className="px-4 py-3 font-medium">Провайдер</th>
                    <th className="px-4 py-3 font-medium">Тип / Тариф</th>
                    <th className="px-4 py-3 font-medium">Env-ключ</th>
                    <th className="px-4 py-3 font-medium">Статус</th>
                    <th className="px-4 py-3 font-medium">Включён</th>
                    <th className="px-4 py-3 font-medium">Платные вызовы</th>
                    <th className="px-4 py-3 font-medium">Лимит / Таймаут</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                  {overview.providers.map((provider) => {
                    const isBusy = updatingProviderId === provider.id;
                    return (
                      <tr
                        key={provider.id}
                        className="transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#182235]/50"
                      >
                        <td className="px-4 py-3.5">
                          <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                            {provider.name}
                          </div>
                          <div className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            {provider.id} · {provider.officialApiType}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap">
                          {provider.costTier === 'internal'
                            ? 'Внутреннее ядро'
                            : provider.costTier === 'free'
                              ? 'Бесплатный тариф'
                              : 'Платный API'}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {provider.envKeyName ? (
                            <div className="space-y-0.5">
                              <div className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                                {provider.envKeyName}
                              </div>
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                                  provider.keyConfigured
                                    ? 'text-[#15803D] dark:text-[#4ADE80]'
                                    : 'text-[#64748B] dark:text-[#94A3B8]'
                                }`}
                              >
                                {provider.keyConfigured ? 'Задан на сервере' : 'Не задан'}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                              Не требуется
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap text-[12px] text-[#475569] dark:text-[#CBD5E1]">
                          {provider.healthStatus}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {isAdminOrOwner ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void toggleProviderFlag(provider, { enabled: !provider.enabled })
                              }
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                                provider.enabled
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                  : 'border-[#CBD5E1] bg-white text-[#475569] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#94A3B8]'
                              }`}
                            >
                              {provider.enabled ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5" />
                              )}
                              {provider.enabled ? 'Включён' : 'Выключен'}
                            </button>
                          ) : (
                            <span className="text-[12px] text-[#475569] dark:text-[#CBD5E1]">
                              {provider.enabled ? 'Включён' : 'Выключен'}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {isAdminOrOwner && provider.isPaid ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void toggleProviderFlag(provider, {
                                  allowPaidCalls: !provider.allowPaidCalls,
                                })
                              }
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                                provider.allowPaidCalls
                                  ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                  : 'border-[#CBD5E1] bg-white text-[#475569] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#94A3B8]'
                              }`}
                            >
                              {provider.allowPaidCalls ? 'Разрешены (mock)' : 'Запрещены'}
                            </button>
                          ) : (
                            <span className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                              {provider.allowPaidCalls ? 'Разрешены' : 'Запрещены'}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[12px] text-[#475569] tabular-nums whitespace-nowrap dark:text-[#CBD5E1]">
                          {provider.maxRequestsPerDay}/д · {provider.timeoutMs} мс
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!isAdminOrOwner && (
              <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                Переключатели провайдеров доступны только ролям ADMIN и OWNER.
              </p>
            )}
          </section>
        )}

        {/* Models & Capabilities Registry */}
        {overview && (
          <section className="space-y-3">
            <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              03. Реестр моделей и возможностей
            </h2>
            <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
              <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                    <th className="px-4 py-3 font-medium">Модель</th>
                    <th className="px-4 py-3 font-medium">Возможности</th>
                    <th className="px-4 py-3 font-medium">Верификация</th>
                    <th className="px-4 py-3 font-medium">Контекст</th>
                    <th className="px-4 py-3 font-medium">Оценка $/1K</th>
                    <th className="px-4 py-3 font-medium">Состояние</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                  {overview.models.map((model) => (
                    <tr
                      key={model.id}
                      className="transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#182235]/50"
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {model.displayName}
                        </div>
                        <div className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {providerNameMap.get(model.providerId) ?? model.providerId} · {model.id}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {model.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[11px] text-[#334155] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#CBD5E1]"
                            >
                              {capabilityLabelMap.get(cap) ?? cap}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-[12px] whitespace-nowrap">
                        {model.capabilitiesVerified ? (
                          <span className="text-[#15803D] dark:text-[#4ADE80]">Подтверждены</span>
                        ) : (
                          <span className="text-[#64748B] dark:text-[#94A3B8]">Не верифицированы</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[12px] text-[#475569] tabular-nums whitespace-nowrap dark:text-[#CBD5E1]">
                        {model.contextWindow > 0 ? model.contextWindow.toLocaleString('ru-RU') : '—'}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[12px] text-[#475569] tabular-nums whitespace-nowrap dark:text-[#CBD5E1]">
                        {model.isPaid
                          ? `${model.inputCostPer1kUsd} / ${model.outputCostPer1kUsd}`
                          : 'Бесплатно'}
                      </td>
                      <td className="px-4 py-3.5 text-[12px] whitespace-nowrap">
                        {model.enabled ? (
                          <span className="text-[#15803D] dark:text-[#4ADE80]">Включена</span>
                        ) : (
                          <span className="text-[#64748B] dark:text-[#94A3B8]">Выключена</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Routing Policy & Cost Controls */}
        {overview && policy && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                04. Политика маршрутизации, fallback и лимиты
              </h2>
            </div>

            <form
              onSubmit={(e) => void handleSavePolicy(e)}
              className="space-y-5 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5 text-[13px]">
                  <span className="font-medium text-[#334155] dark:text-[#CBD5E1]">
                    Предпочтительный провайдер
                  </span>
                  <select
                    value={policyDraft.preferredProviderId ?? ''}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        preferredProviderId: e.target.value || null,
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    <option value="">Автоматический выбор</option>
                    {overview.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5 text-[13px]">
                  <span className="font-medium text-[#334155] dark:text-[#CBD5E1]">
                    Предпочтительная модель
                  </span>
                  <select
                    value={policyDraft.preferredModelId ?? ''}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        preferredModelId: e.target.value || null,
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    <option value="">Автоматический выбор</option>
                    {overview.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} ({m.providerId})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-2">
                <p className="text-[13px] font-medium text-[#334155] dark:text-[#CBD5E1]">
                  Цепочка fallback-моделей (до 5)
                </p>
                <div className="flex flex-wrap gap-2">
                  {overview.models.map((m) => {
                    const selected = (policyDraft.fallbackModelIds ?? []).includes(m.id);
                    const order = (policyDraft.fallbackModelIds ?? []).indexOf(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleFallbackModel(m.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors ${
                          selected
                            ? 'border-[#2563EB] bg-[#EFF6FF] font-medium text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E293B] dark:text-[#93C5FD]'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#94A3B8]'
                        }`}
                      >
                        {selected ? `${order + 1}. ` : ''}
                        {m.displayName}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Лимит / час</span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={policyDraft.maxRequestsPerHour ?? 0}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        maxRequestsPerHour: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Лимит / день</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={policyDraft.maxRequestsPerDay ?? 0}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        maxRequestsPerDay: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Лимит $ / день</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={policyDraft.maxCostUsdPerDay ?? 0}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        maxCostUsdPerDay: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Лимит $ / месяц</span>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={policyDraft.maxCostUsdPerMonth ?? 0}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        maxCostUsdPerMonth: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Таймаут (мс)</span>
                  <input
                    type="number"
                    min={500}
                    max={120000}
                    step={500}
                    value={policyDraft.timeoutMs ?? 15000}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        timeoutMs: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Макс. fallback</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={policyDraft.maxFallbacks ?? 2}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({
                        ...prev,
                        maxFallbacks: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-6 border-t border-[#E2E8F0] pt-4 text-[13px] dark:border-[#1F2937]">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[#334155] dark:text-[#CBD5E1]">
                  <input
                    type="checkbox"
                    checked={Boolean(policyDraft.allowPaidCalls)}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({ ...prev, allowPaidCalls: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  Разрешить платные модели (по умолчанию false; в этапе 4 всё равно mock)
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[#334155] dark:text-[#CBD5E1]">
                  <input
                    type="checkbox"
                    checked={Boolean(policyDraft.allowUnsafeRetry)}
                    onChange={(e) =>
                      setPolicyDraft((prev) => ({ ...prev, allowUnsafeRetry: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  Разрешить fallback для неидемпотентных операций
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingPolicy}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {savingPolicy ? 'Сохранение...' : 'Сохранить политику'}
                </button>
              </div>
            </form>
          </section>
        )}

        {/* Safe Mock Dry-Run Simulator */}
        {overview && (
          <section className="space-y-3">
            <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              05. Проверка маршрутизатора и fallback (mock dry-run)
            </h2>
            <form
              onSubmit={(e) => void handleRunSimulation(e)}
              className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
            >
              <label className="block space-y-1.5 text-[13px]">
                <span className="font-medium text-[#334155] dark:text-[#CBD5E1]">
                  Тестовый запрос (не отправляется во внешние API)
                </span>
                <textarea
                  rows={2}
                  value={simPrompt}
                  onChange={(e) => setSimPrompt(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                />
              </label>

              <div className="space-y-1.5">
                <p className="text-[12px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                  Требуемые возможности
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {overview.capabilityCatalog.map((cap) => {
                    const active = simCaps.includes(cap.id);
                    return (
                      <button
                        key={cap.id}
                        type="button"
                        onClick={() => toggleSimCapability(cap.id)}
                        className={`rounded-md border px-2.5 py-1 text-[12px] transition-colors ${
                          active
                            ? 'border-[#2563EB] bg-[#EFF6FF] font-medium text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E293B] dark:text-[#93C5FD]'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#94A3B8]'
                        }`}
                      >
                        {cap.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Сложность</span>
                  <select
                    value={simComplexity}
                    onChange={(e) =>
                      setSimComplexity(e.target.value as 'simple' | 'moderate' | 'complex' | 'critical')
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[13px] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    {COMPLEXITY_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Приоритетная модель</span>
                  <select
                    value={simPreferredModel}
                    onChange={(e) => setSimPreferredModel(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[13px] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    <option value="">По политике / авто</option>
                    {overview.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Сымитировать сбой на</span>
                  <select
                    value={simFailModel}
                    onChange={(e) => setSimFailModel(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[13px] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    <option value="">Без сбоя</option>
                    {overview.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Тип сбоя</span>
                  <select
                    value={simFailMode}
                    disabled={!simFailModel}
                    onChange={(e) =>
                      setSimFailMode(
                        e.target.value as 'unavailable' | 'timeout' | 'error' | 'rate_limit',
                      )
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[13px] disabled:opacity-50 dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    {FAILURE_MODES.map((mode) => (
                      <option key={mode.id} value={mode.id}>
                        {mode.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[#475569] dark:text-[#CBD5E1]">
                  <input
                    type="checkbox"
                    checked={simSafeRetry}
                    onChange={(e) => setSimSafeRetry(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  Операция идемпотентна (безопасен fallback)
                </label>

                <button
                  type="submit"
                  disabled={simLoading}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
                >
                  <Play className="h-3.5 w-3.5" />
                  {simLoading ? 'Маршрутизация...' : 'Запустить mock-маршрутизацию'}
                </button>
              </div>

              {simError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  {simError}
                </div>
              )}

              {simResult && (
                <div className="space-y-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                      Выбрано: {simResult.selectedDisplayName}{' '}
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        ({simResult.selectedProviderId} / {simResult.selectedModelId})
                      </span>
                    </div>
                    <div className="font-mono text-[12px] text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                      {simResult.latencyMs} мс · {formatUsd(simResult.estimatedCostUsd)} · mock
                    </div>
                  </div>
                  <p className="text-[12.5px] text-[#475569] dark:text-[#CBD5E1]">
                    {simResult.selectionReason}
                    {simResult.fallbackUsed ? ' (сработал fallback)' : ''}
                  </p>
                  <div className="whitespace-pre-wrap rounded-md border border-[#E2E8F0] bg-white p-3 text-[12.5px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]">
                    {simResult.content}
                  </div>
                  {simResult.attempts.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[12px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                        Журнал попыток:
                      </p>
                      {simResult.attempts.map((a) => (
                        <div
                          key={`${a.attemptOrder}-${a.modelId}`}
                          className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] text-[#475569] dark:text-[#CBD5E1]"
                        >
                          <span>
                            #{a.attemptOrder} {a.providerId}/{a.modelId} → {a.outcome}
                            {a.fallbackReason ? ` (${a.fallbackReason})` : ''}
                            {a.errorCode ? ` [${a.errorCode}]` : ''}
                          </span>
                          <span>{a.latencyMs} мс</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {simResult.warnings.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-amber-800 dark:text-amber-300">
                      {simResult.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </form>
          </section>
        )}

        {/* Audit History */}
        <section className="space-y-3">
          <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
            06. Журнал решений маршрутизатора
          </h2>
          <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
            {audit.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-[#64748B] dark:text-[#94A3B8]">
                Записей маршрутизации пока нет. Запустите проверку mock dry-run выше.
              </p>
            ) : (
              <table className="w-full min-w-[760px] border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                    <th className="px-4 py-2.5 font-medium">Время</th>
                    <th className="px-4 py-2.5 font-medium">Модель</th>
                    <th className="px-4 py-2.5 font-medium">Результат</th>
                    <th className="px-4 py-2.5 font-medium">Fallback / Ошибка</th>
                    <th className="px-4 py-2.5 font-medium">Токены / Стоимость</th>
                    <th className="px-4 py-2.5 font-medium">Режим</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                  {audit.map((row) => (
                    <tr
                      key={row.id}
                      className="transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#182235]/50"
                    >
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#64748B] tabular-nums whitespace-nowrap dark:text-[#94A3B8]">
                        {formatDateTime(row.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#0F172A] dark:text-[#F1F5F9]">
                        {row.selectedProviderId}/{row.selectedModelId}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={
                            row.outcome === 'success'
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : row.outcome === 'blocked'
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {row.outcome}
                        </span>
                        {row.latencyMs !== null && (
                          <span className="ml-1.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                            {row.latencyMs}мс
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#475569] dark:text-[#CBD5E1]">
                        {row.fallbackUsed ? (
                          <span className="text-[#1D4ED8] dark:text-[#60A5FA]">
                            Fallback #{row.attemptOrder}
                            {row.fallbackReason ? `: ${row.fallbackReason}` : ''}
                          </span>
                        ) : row.errorCode ? (
                          <span className="text-red-600 dark:text-red-400">
                            {row.errorCode}
                            {row.errorMessage ? `: ${row.errorMessage}` : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#475569] tabular-nums whitespace-nowrap dark:text-[#CBD5E1]">
                        {row.inputTokens ?? 0}/{row.outputTokens ?? 0} · {formatUsd(row.estimatedCostUsd)}
                      </td>
                      <td className="px-4 py-2.5 text-[11.5px] text-[#64748B] whitespace-nowrap dark:text-[#94A3B8]">
                        {row.isMock ? 'mock' : 'real'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
