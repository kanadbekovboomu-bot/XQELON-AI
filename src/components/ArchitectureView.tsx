import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, RefreshCw, Wrench } from 'lucide-react';
import type {
  ArchitectureOverviewDTO,
  HealthResponseDTO,
  ModuleReadiness,
} from '../../shared/types.ts';
import { fetchArchitectureOverview, fetchHealth } from '../lib/api.ts';

function renderReadiness(status: ModuleReadiness) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#15803D] dark:text-[#4ADE80] whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Активен
      </span>
    );
  }
  if (status === 'configured') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] whitespace-nowrap">
        <Wrench className="h-3.5 w-3.5 shrink-0" />
        Подготовлен
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#64748B] dark:text-[#94A3B8] whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 shrink-0" />
      Запланирован
    </span>
  );
}

export function ArchitectureView() {
  const [overview, setOverview] = useState<ArchitectureOverviewDTO | null>(null);
  const [health, setHealth] = useState<HealthResponseDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [archData, healthData] = await Promise.all([
        fetchArchitectureOverview(),
        fetchHealth(),
      ]);
      setOverview(archData);
      setHealth(healthData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить данные архитектуры.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-4xl space-y-10">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-6 dark:border-[#1F2937]">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-[#F1F5F9]">
              Архитектура XQELON AI Core
            </h1>
            <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Фактическое состояние архитектуры Hybrid Multi-AI (этап 6: Memory System). Данные загружаются
              напрямую из REST API без вызова платных внешних API (mock-режим).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:hover:bg-[#182235] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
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

        {health && (
          <section className="space-y-3">
            <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              01. Состояние серверного контура
            </h2>
            <div className="grid grid-cols-1 gap-6 border-t border-b border-[#E2E8F0] py-5 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#1F2937]">
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Версия API</p>
                <p className="mt-1 font-mono text-[15px] font-medium text-[#0F172A] dark:text-[#F1F5F9] tabular-nums">
                  /api/{health.apiVersion}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Хранилище данных</p>
                <p className="mt-1 text-[14px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  {health.database.connected
                    ? 'PostgreSQL (подключено)'
                    : health.database.configured
                      ? 'PostgreSQL настроен (нет связи)'
                      : 'Память (задайте PG_* в .env)'}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Авторизация</p>
                <p className="mt-1 text-[14px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  {health.auth.ownerBootstrapped
                    ? 'Активна (OWNER создан)'
                    : 'Активна (ожидает OWNER)'}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">Архитектура ИИ</p>
                <p className="mt-1 text-[14px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  Hybrid Multi-AI (этап 6)
                </p>
              </div>
            </div>
          </section>
        )}

        {overview && (
          <>
            <section className="space-y-3">
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                02. Модули платформы
              </h2>
              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
                <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                      <th className="px-4 py-3 font-medium">Модуль</th>
                      <th className="px-4 py-3 font-medium">Назначение</th>
                      <th className="px-4 py-3 font-medium">Контракт</th>
                      <th className="px-4 py-3 font-medium">Этап</th>
                      <th className="px-4 py-3 font-medium">Статус</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                    {overview.modules.map((mod) => (
                      <tr
                        key={mod.id}
                        className="transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#182235]/60"
                      >
                        <td className="px-4 py-3.5 font-medium text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap">
                          {mod.name}
                        </td>
                        <td className="px-4 py-3.5 text-[#475569] dark:text-[#CBD5E1]">
                          {mod.summary}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[12px] text-[#64748B] dark:text-[#94A3B8] whitespace-nowrap">
                          {mod.contractPath}
                        </td>
                        <td className="px-4 py-3.5 text-[#475569] dark:text-[#CBD5E1] tabular-nums whitespace-nowrap">
                          Этап {mod.targetStage}
                        </td>
                        <td className="px-4 py-3.5">{renderReadiness(mod.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                03. Реестр внешних ИИ-провайдеров
              </h2>
              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
                <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                      <th className="px-4 py-3 font-medium">Провайдер</th>
                      <th className="px-4 py-3 font-medium">Официальный интерфейс</th>
                      <th className="px-4 py-3 font-medium">Переменная окружения</th>
                      <th className="px-4 py-3 font-medium">Ключ на сервере</th>
                      <th className="px-4 py-3 font-medium">Подключение</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                    {overview.providers.map((provider) => (
                      <tr
                        key={provider.id}
                        className="transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#182235]/60"
                      >
                        <td className="px-4 py-3.5 font-medium text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap">
                          {provider.name}
                        </td>
                        <td className="px-4 py-3.5 text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap">
                          {provider.officialApiType}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[12px] text-[#64748B] dark:text-[#94A3B8] whitespace-nowrap">
                          {provider.envKeyName}
                        </td>
                        <td className="px-4 py-3.5 text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap">
                          {provider.configured ? 'Обнаружен' : 'Не задан'}
                        </td>
                        <td className="px-4 py-3.5 text-[#64748B] dark:text-[#94A3B8] whitespace-nowrap">
                          Mock-адаптер (этап 4, платные вызовы выключены)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3 pb-4">
              <h2 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                04. Запланированные стратегии маршрутизации
              </h2>
              <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#1F2937] dark:border-[#1F2937] dark:bg-[#111827]">
                {overview.routingStrategies.map((strategy) => (
                  <div
                    key={strategy.id}
                    className="flex flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-[14px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {strategy.label}
                      </p>
                      <p className="mt-0.5 text-[13px] text-[#64748B] dark:text-[#94A3B8]">
                        {strategy.description}
                      </p>
                    </div>
                    <div className="shrink-0">{renderReadiness(strategy.status)}</div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {loading && !overview && (
          <div className="space-y-4">
            <div className="h-24 rounded-xl bg-[#E2E8F0]/60 dark:bg-[#111827]" />
            <div className="h-64 rounded-xl bg-[#E2E8F0]/60 dark:bg-[#111827]" />
          </div>
        )}
      </div>
    </div>
  );
}
