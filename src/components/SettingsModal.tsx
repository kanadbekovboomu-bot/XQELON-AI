import { useEffect, useState } from 'react';
import { Download, Monitor, Moon, Sun, Trash2, X } from 'lucide-react';
import type { RoutingStrategy, ThemePreference, UserSettingsDTO } from '../../shared/types.ts';
import type { UpdateSettingsInput } from '../../shared/validation.ts';

interface SettingsModalProps {
  isOpen: boolean;
  settings: UserSettingsDTO;
  themePreference: ThemePreference;
  conversationCount: number;
  onClose: () => void;
  onSaveSettings: (patch: UpdateSettingsInput) => Promise<void>;
  onChangeTheme: (theme: ThemePreference) => void;
  onExportHistory: () => void;
  onClearHistory: () => Promise<void>;
}

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemePreference;
  label: string;
  icon: typeof Sun;
}> = [
  { id: 'light', label: 'Светлая', icon: Sun },
  { id: 'dark', label: 'Тёмная', icon: Moon },
  { id: 'system', label: 'Системная', icon: Monitor },
];

export function SettingsModal({
  isOpen,
  settings,
  themePreference,
  conversationCount,
  onClose,
  onSaveSettings,
  onChangeTheme,
  onExportHistory,
  onClearHistory,
}: SettingsModalProps) {
  const [displayName, setDisplayName] = useState(settings.displayName);
  const [preferredLanguage, setPreferredLanguage] = useState<'ru' | 'en'>(settings.preferredLanguage);
  const [compactMode, setCompactMode] = useState(settings.compactMode);
  const [routingStrategy, setRoutingStrategy] = useState<RoutingStrategy>(
    settings.defaultRoutingStrategy,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDisplayName(settings.displayName);
      setPreferredLanguage(settings.preferredLanguage);
      setCompactMode(settings.compactMode);
      setRoutingStrategy(settings.defaultRoutingStrategy);
      setError(null);
      setConfirmClear(false);
    }
  }, [isOpen, settings]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSave = async () => {
    const trimmed = displayName.trim();
    if (!trimmed) {
      setError('Укажите имя пользователя.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveSettings({
        displayName: trimmed,
        theme: themePreference,
        preferredLanguage,
        compactMode,
        defaultRoutingStrategy: routingStrategy,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить настройки.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <button
        type="button"
        aria-label="Закрыть настройки"
        onClick={onClose}
        className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-[1px]"
      />
      <div className="relative z-10 flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4 dark:border-[#1F2937]">
          <h2
            id="settings-modal-title"
            className="font-display text-[17px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]"
          >
            Настройки пользователя
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно настроек"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#182235] dark:hover:text-[#F1F5F9]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {/* Theme */}
          <div className="space-y-2">
            <label className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
              Тема оформления
            </label>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F1F5F9] p-1 dark:bg-[#0B0F17]">
              {THEME_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = themePreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeTheme(opt.id)}
                    className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
                      active
                        ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#182235] dark:text-[#F1F5F9]'
                        : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Display Name */}
          <div className="space-y-2">
            <label
              htmlFor="settings-display-name"
              className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
            >
              Отображаемое имя
            </label>
            <input
              id="settings-display-name"
              type="text"
              value={displayName}
              maxLength={80}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:focus:border-[#3B82F6]"
            />
          </div>

          {/* Language & Routing */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label
                htmlFor="settings-language"
                className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
              >
                Язык интерфейса
              </label>
              <select
                id="settings-language"
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value as 'ru' | 'en')}
                className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:focus:border-[#3B82F6]"
              >
                <option value="ru">Русский</option>
                <option value="en">English (этап 2)</option>
              </select>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="settings-routing"
                className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
              >
                Стратегия AI Core (этап 2)
              </label>
              <select
                id="settings-routing"
                value={routingStrategy}
                onChange={(e) => setRoutingStrategy(e.target.value as RoutingStrategy)}
                className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:focus:border-[#3B82F6]"
              >
                <option value="single">Одна модель</option>
                <option value="failover">Резервное переключение</option>
                <option value="parallel">Параллельный запуск</option>
              </select>
            </div>
          </div>

          {/* Compact Mode */}
          <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937]">
            <div>
              <p className="text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                Компактный режим чата
              </p>
              <p className="text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                Уменьшает вертикальные отступы между сообщениями.
              </p>
            </div>
            <input
              type="checkbox"
              checked={compactMode}
              onChange={(e) => setCompactMode(e.target.checked)}
              className="h-4.5 w-4.5 rounded border-[#CBD5E1] accent-[#2563EB]"
            />
          </label>

          {/* Data management */}
          <div className="space-y-3 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937]">
            <p className="text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
              Управление историей ({conversationCount})
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onExportHistory}
                disabled={conversationCount === 0}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-50 dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:hover:bg-[#182235] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Экспорт JSON
              </button>

              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  disabled={conversationCount === 0}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3.5 py-2 text-[13px] font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Очистить историю
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearHistory();
                      setConfirmClear(false);
                    }}
                    className="rounded-lg bg-red-600 px-3.5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-red-700 whitespace-nowrap"
                  >
                    Подтвердить удаление
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-lg px-3 py-2 text-[13px] font-medium text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#182235] whitespace-nowrap"
                  >
                    Отмена
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] px-6 py-4 dark:border-[#1F2937]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-[13px] font-medium text-[#475569] transition-colors hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#182235] whitespace-nowrap"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-lg bg-[#0F172A] px-5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] whitespace-nowrap"
          >
            {saving ? 'Сохранение...' : 'Сохранить'}
          </button>
        </div>
      </div>
    </div>
  );
}
