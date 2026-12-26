import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  Clock,
  FolderKanban,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ConversationDTO } from '../../shared/types.ts';
import {
  ALL_MEMORY_CATEGORIES,
  type MemoryCategory,
  type MemoryContradictionDTO,
  type MemoryEntryDTO,
  type MemoryEntryDetailDTO,
  type MemoryProjectDTO,
  type MemoryScope,
  type MemorySearchResponseDTO,
  type MemoryUserSettingsDTO,
  type ShortTermContextDTO,
} from '../../shared/memory-types.ts';
import {
  clearAllMemory,
  clearProjectMemories,
  createMemoryEntry,
  createMemoryProject,
  deleteMemoryEntry,
  deleteMemoryProject,
  fetchMemoryContradictions,
  fetchMemoryEntries,
  fetchMemoryEntryDetail,
  fetchMemoryProjects,
  fetchMemorySettings,
  fetchShortTermMemoryContext,
  resolveMemoryContradiction,
  runMemoryConsolidation,
  searchMemory,
  updateMemoryEntry,
  updateMemorySettings,
} from '../lib/api.ts';

type MemoryTab = 'all' | 'short-term' | 'long-term' | 'projects' | 'preferences' | 'conflicts' | 'privacy';

interface MemoryManagerViewProps {
  conversations: ConversationDTO[];
}

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: 'Предпочтения',
  fact: 'Факты',
  decision: 'Решения',
  project_context: 'Контекст проекта',
  temporary: 'Временное',
  workflow: 'Процессы',
  constraint: 'Ограничения',
};

const SCOPE_LABELS: Record<MemoryScope, string> = {
  session: 'Временная (session)',
  user: 'Долгосрочная (user)',
  project: 'Проектная (project)',
  global: 'Глобальная (global)',
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function splitLinesOrCommas(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function MemoryManagerView({ conversations }: MemoryManagerViewProps) {
  const [activeTab, setActiveTab] = useState<MemoryTab>('all');
  const [settings, setSettings] = useState<MemoryUserSettingsDTO | null>(null);
  const [entries, setEntries] = useState<MemoryEntryDTO[]>([]);
  const [projects, setProjects] = useState<MemoryProjectDTO[]>([]);
  const [contradictions, setContradictions] = useState<MemoryContradictionDTO[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResult, setSearchResult] = useState<MemorySearchResponseDTO | null>(null);

  // Create entry form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newScope, setNewScope] = useState<MemoryScope>('user');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('fact');
  const [newKey, setNewKey] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newProjectId, setNewProjectId] = useState('');
  const [newSensitiveConsent, setNewSensitiveConsent] = useState(false);

  // Edit entry state
  const [editingEntry, setEditingEntry] = useState<MemoryEntryDetailDTO | null>(null);
  const [editKey, setEditKey] = useState('');
  const [editContent, setEditContent] = useState('');

  // Project create form
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [projName, setProjName] = useState('');
  const [projGoals, setProjGoals] = useState('');
  const [projStack, setProjStack] = useState('');
  const [projDecisions, setProjDecisions] = useState('');
  const [projStage, setProjStage] = useState('');
  const [projDone, setProjDone] = useState('');
  const [projRemaining, setProjRemaining] = useState('');
  const [projConstraints, setProjConstraints] = useState('');

  // Short-term conversation context viewer
  const [selectedConvId, setSelectedConvId] = useState(conversations[0]?.id ?? '');
  const [shortTermContext, setShortTermContext] = useState<ShortTermContextDTO | null>(null);

  // Conflict resolution drafts
  const [conflictNotes, setConflictNotes] = useState<Record<string, string>>({});

  // Clear all inline confirmation
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, e, p, c] = await Promise.all([
        fetchMemorySettings(),
        fetchMemoryEntries({ includeExpired: true, limit: 200 }),
        fetchMemoryProjects(),
        fetchMemoryContradictions(),
      ]);
      setSettings(s);
      setEntries(e);
      setProjects(p);
      setContradictions(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить систему памяти.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedConvId && conversations.length > 0) {
      setSelectedConvId(conversations[0].id);
    }
  }, [conversations, selectedConvId]);

  const handleEnableMemoryWithConsent = async (enabled: boolean) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateMemorySettings(
        enabled
          ? {
              memoryEnabled: true,
              shortTermEnabled: true,
              longTermEnabled: true,
              projectMemoryEnabled: true,
              grantConsent: true,
            }
          : {
              memoryEnabled: false,
            },
      );
      setSettings(updated);
      setNotice(enabled ? 'Память включена с вашим явным согласием.' : 'Память отключена. Долгосрочная память больше не используется.');
      setSearchResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить настройки памяти.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCategory = async (category: MemoryCategory) => {
    if (!settings) return;
    const next = settings.enabledCategories.includes(category)
      ? settings.enabledCategories.filter((c) => c !== category)
      : [...settings.enabledCategories, category];
    if (next.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateMemorySettings({ enabledCategories: next });
      setSettings(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось изменить список категорий.');
    } finally {
      setSaving(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await searchMemory({ queryText: searchQuery, limit: 25 });
      setSearchResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка поиска по памяти.');
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKey.trim() || !newContent.trim()) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await createMemoryEntry({
        scope: newScope,
        category: newCategory,
        memoryKey: newKey.trim(),
        content: newContent.trim(),
        projectId: newProjectId || null,
        explicitSensitiveConsent: newSensitiveConsent,
      });
      setNewKey('');
      setNewContent('');
      setNewSensitiveConsent(false);
      setShowCreateForm(false);
      setNotice('Запись сохранена в памяти.');
      setSearchResult(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить запись памяти.');
    } finally {
      setSaving(false);
    }
  };

  const openEntryDetail = async (id: string) => {
    setError(null);
    try {
      const detail = await fetchMemoryEntryDetail(id);
      setEditingEntry(detail);
      setEditKey(detail.memoryKey);
      setEditContent(detail.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось открыть запись памяти.');
    }
  };

  const handleSaveEdit = async () => {
    if (!editingEntry) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateMemoryEntry(editingEntry.id, {
        memoryKey: editKey.trim(),
        content: editContent.trim(),
        confirm: true,
      });
      setEditingEntry(updated);
      setNotice('Запись обновлена, история изменений сохранена.');
      setSearchResult(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить изменения.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmEntry = async (id: string) => {
    setError(null);
    try {
      await updateMemoryEntry(id, { confirm: true, reason: 'Подтверждено актуальным.' });
      setNotice('Актуальность записи подтверждена.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось подтвердить запись.');
    }
  };

  const handleDeleteEntry = async (id: string) => {
    setError(null);
    try {
      await deleteMemoryEntry(id);
      if (editingEntry?.id === id) setEditingEntry(null);
      setSearchResult(null);
      setNotice('Запись, её история и поисковый кэш удалены.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить запись.');
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await createMemoryProject({
        name: projName.trim(),
        goals: projGoals.trim(),
        techStack: splitLinesOrCommas(projStack),
        architectureDecisions: splitLinesOrCommas(projDecisions),
        currentStage: projStage.trim(),
        completedTasks: splitLinesOrCommas(projDone),
        remainingTasks: splitLinesOrCommas(projRemaining),
        constraints: splitLinesOrCommas(projConstraints),
      });
      setProjName('');
      setProjGoals('');
      setProjStack('');
      setProjDecisions('');
      setProjStage('');
      setProjDone('');
      setProjRemaining('');
      setProjConstraints('');
      setShowProjectForm(false);
      setNotice('Проект памяти создан.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать проект памяти.');
    } finally {
      setSaving(false);
    }
  };

  const handleConsolidate = async () => {
    setSaving(true);
    setError(null);
    try {
      const report = await runMemoryConsolidation();
      setNotice(
        `Консолидация: проверено ${report.scannedCount}, дубликатов объединено ${report.duplicatesMerged}, противоречий ${report.contradictionsFound}, устарело ${report.expiredMarked}.`,
      );
      setSearchResult(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить консолидацию.');
    } finally {
      setSaving(false);
    }
  };

  const handleResolveContradiction = async (
    id: string,
    resolution: 'keep_a' | 'keep_b' | 'keep_both' | 'dismiss',
  ) => {
    const note = (conflictNotes[id] ?? '').trim() || `Решение: ${resolution}`;
    setSaving(true);
    setError(null);
    try {
      await resolveMemoryContradiction({ id, resolution, note });
      setNotice('Противоречие разрешено.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось разрешить противоречие.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadShortTerm = async () => {
    if (!selectedConvId) return;
    setError(null);
    try {
      const ctx = await fetchShortTermMemoryContext(selectedConvId);
      setShortTermContext(ctx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить краткосрочный контекст.');
    }
  };

  const handleClearAllMemory = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await clearAllMemory();
      setConfirmClearAll(false);
      setEditingEntry(null);
      setSearchResult(null);
      setNotice(`Вся память очищена: записей ${res.deletedEntries}, проектов ${res.deletedProjects}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось очистить память.');
    } finally {
      setSaving(false);
    }
  };

  const filteredEntries = entries.filter((item) => {
    if (activeTab === 'short-term') return item.scope === 'session' || item.category === 'temporary';
    if (activeTab === 'long-term') return item.scope === 'user' || item.scope === 'global';
    if (activeTab === 'preferences') return item.category === 'preference';
    return true;
  });

  const openContradictionsCount = contradictions.filter((c) => c.status === 'open').length;

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-5 dark:border-[#1F2937]">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Brain className="h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
              <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-[#F1F5F9]">
                Memory Manager
              </h1>
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
                KEYWORD + RECENCY • NO EMBEDDINGS
              </span>
            </div>
            <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Управление временной, долгосрочной и проектной памятью. Секреты и платёжные данные
              блокируются автоматически, а все сохранённые записи считаются недоверенными данными
              (не становятся системными инструкциями). Поиск работает без векторных и платных API.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {settings && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleEnableMemoryWithConsent(!settings.memoryEnabled)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors ${
                  settings.memoryEnabled
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                {settings.memoryEnabled ? 'Память включена' : 'Включить память (согласие)'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:hover:bg-[#182235]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Обновить
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {/* Privacy off notice */}
        {settings && !settings.memoryEnabled && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-[13px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-medium">По умолчанию долгосрочная и проектная память выключены.</p>
            <p className="mt-1 text-[12px]">
              Нажмите «Включить память (согласие)», чтобы разрешить XQELON AI сохранять полезные сведения и
              выполнять поиск по вашей личной памяти.
            </p>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-2 dark:border-[#1F2937]">
          {[
            { id: 'all', label: `Общая (${entries.length})` },
            { id: 'short-term', label: 'Временная' },
            { id: 'long-term', label: 'Долгосрочная' },
            { id: 'projects', label: `Проекты (${projects.length})` },
            { id: 'preferences', label: 'Предпочтения' },
            { id: 'conflicts', label: `Конфликты (${openContradictionsCount})` },
            { id: 'privacy', label: 'Приватность' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as MemoryTab)}
              className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#0F172A] text-white dark:bg-[#2563EB]'
                  : 'text-[#475569] hover:bg-[#E2E8F0]/60 dark:text-[#94A3B8] dark:hover:bg-[#182235]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search & Actions Bar */}
        {activeTab !== 'privacy' && activeTab !== 'projects' && activeTab !== 'conflicts' && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <form onSubmit={(e) => void handleSearch(e)} className="flex flex-1 gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск по ключевым словам в памяти..."
                  className="w-full rounded-lg border border-[#E2E8F0] bg-white py-2 pl-9 pr-3 text-[13px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]"
              >
                Найти
              </button>
            </form>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-[13px] font-medium text-white hover:bg-[#1D4ED8]"
              >
                <Plus className="h-4 w-4" />
                Добавить
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConsolidate()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Консолидация
              </button>
            </div>
          </div>
        )}

        {/* Create Entry Form */}
        {showCreateForm && (
          <form
            onSubmit={(e) => void handleCreateEntry(e)}
            className="space-y-3 rounded-xl border border-[#2563EB]/40 bg-white p-5 dark:border-[#3B82F6]/40 dark:bg-[#111827]"
          >
            <h3 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              Новая запись памяти
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <select
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as MemoryScope)}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              >
                {(Object.keys(SCOPE_LABELS) as MemoryScope[]).map((s) => (
                  <option key={s} value={s}>{SCOPE_LABELS[s]}</option>
                ))}
              </select>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              >
                {ALL_MEMORY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                ))}
              </select>
              <select
                value={newProjectId}
                onChange={(e) => setNewProjectId(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
              >
                <option value="">Без привязки к проекту</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <input
              type="text"
              required
              maxLength={120}
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="Ключ / тема (например: Стиль ответов или Стек проекта)"
              className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
            />
            <textarea
              rows={3}
              required
              maxLength={4000}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Полезный факт, предпочтение или решение (пароли, токены и карты автоматически блокируются)..."
              className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] text-[#0F172A] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-[12px] text-[#475569] dark:text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={newSensitiveConsent}
                  onChange={(e) => setNewSensitiveConsent(e.target.checked)}
                />
                Явное разрешение, если запись содержит чувствительные личные данные
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-[12px] font-medium text-[#475569] dark:border-[#1F2937] dark:text-[#CBD5E1]"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-[12px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  Сохранить
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Search Results Banner */}
        {searchResult && activeTab !== 'privacy' && activeTab !== 'projects' && activeTab !== 'conflicts' && (
          <section className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 dark:border-blue-900/60 dark:bg-blue-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Результаты поиска ({searchResult.results.length})
              </p>
              <button
                type="button"
                onClick={() => setSearchResult(null)}
                className="text-[12px] font-medium text-[#2563EB] underline"
              >
                Сбросить
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              {searchResult.honestNotice}
            </p>
            {searchResult.results.length > 0 && (
              <div className="mt-3 space-y-2">
                {searchResult.results.map((r) => (
                  <div
                    key={r.entry.id}
                    className="rounded-lg border border-[#E2E8F0] bg-white p-3 text-[12px] dark:border-[#1F2937] dark:bg-[#111827]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {r.entry.memoryKey}
                      </span>
                      <span className="font-mono text-[11px] text-[#2563EB] dark:text-[#60A5FA]">
                        score={r.relevanceScore} • recency={r.recencyScore}
                      </span>
                    </div>
                    <p className="mt-1 text-[#334155] dark:text-[#CBD5E1]">{r.entry.content}</p>
                    <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {r.matchReason}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Short-Term Context Inspector */}
        {activeTab === 'short-term' && (
          <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#2563EB]" />
                <h3 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  Окно краткосрочного контекста (Short-Term Memory)
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={selectedConvId}
                  onChange={(e) => setSelectedConvId(e.target.value)}
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-[12px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                >
                  {conversations.length === 0 && <option value="">Нет разговоров</option>}
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>{c.title}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedConvId}
                  onClick={() => void handleLoadShortTerm()}
                  className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50 dark:bg-[#2563EB]"
                >
                  Собрать контекст
                </button>
              </div>
            </div>
            {shortTermContext && (
              <div className="space-y-2 text-[12px]">
                <p className="text-[#64748B] dark:text-[#94A3B8]">
                  Элементов: {shortTermContext.items.length}/{shortTermContext.maxEntries} • Объём: {shortTermContext.usedChars}/{shortTermContext.maxChars} симв. • Отсечено: {shortTermContext.truncatedCount}
                </p>
                <pre className="max-h-52 overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[11px] text-[#334155] dark:border-[#1F2937] dark:bg-[#0B0F17] dark:text-[#CBD5E1]">
                  {shortTermContext.safeDataBlock || 'Контекст пуст.'}
                </pre>
              </div>
            )}
          </section>
        )}

        {/* Entries List & Editor Split */}
        {(activeTab === 'all' ||
          activeTab === 'short-term' ||
          activeTab === 'long-term' ||
          activeTab === 'preferences') && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-2.5 lg:col-span-7">
              {loading ? (
                <div className="flex h-40 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1F2937] dark:bg-[#111827]">
                  <Loader2 className="h-5 w-5 animate-spin text-[#2563EB]" />
                </div>
              ) : filteredEntries.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center text-[13px] text-[#64748B] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
                  В этом разделе записей памяти пока нет.
                </div>
              ) : (
                filteredEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-xl border bg-white p-4 transition-colors dark:bg-[#111827] ${
                      editingEntry?.id === entry.id
                        ? 'border-[#2563EB] dark:border-[#3B82F6]'
                        : 'border-[#E2E8F0] dark:border-[#1F2937]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                          {entry.memoryKey}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[10px]">
                          <span className="rounded border border-[#E2E8F0] px-1.5 py-0.5 text-[#475569] dark:border-[#334155] dark:text-[#CBD5E1]">
                            {entry.scope}
                          </span>
                          <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
                            {CATEGORY_LABELS[entry.category]}
                          </span>
                          <span className="rounded border border-[#E2E8F0] px-1.5 py-0.5 text-[#64748B] dark:border-[#334155] dark:text-[#94A3B8]">
                            {entry.status}
                          </span>
                          {entry.untrustedFlag && (
                            <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                              <ShieldAlert className="h-3 w-3" />
                              untrusted data
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleConfirmEntry(entry.id)}
                          title="Подтвердить актуальность"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/40"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void openEntryDetail(entry.id)}
                          title="Просмотреть / редактировать"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#2563EB] dark:hover:bg-blue-950/40"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteEntry(entry.id)}
                          title="Удалить запись"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-[13px] leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                      {entry.content}
                    </p>
                    <p className="mt-2 font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                      создано: {formatDate(entry.createdAt)} • подтверждено: {formatDate(entry.lastConfirmedAt)}
                      {entry.expiresAt ? ` • истекает: ${formatDate(entry.expiresAt)}` : ''}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="lg:col-span-5">
              {!editingEntry ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center text-[13px] text-[#64748B] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
                  Выберите запись слева, чтобы отредактировать её или просмотреть историю изменений.
                </div>
              ) : (
                <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]">
                  <h3 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                    Редактирование и история
                  </h3>
                  <input
                    type="text"
                    value={editKey}
                    onChange={(e) => setEditKey(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                  />
                  <textarea
                    rows={4}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                  />
                  <div className="flex justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDeleteEntry(editingEntry.id)}
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[12px] font-medium text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                    >
                      Удалить
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveEdit()}
                      className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-[12px] font-medium text-white hover:bg-[#1D4ED8]"
                    >
                      Сохранить изменения
                    </button>
                  </div>

                  <div className="border-t border-[#E2E8F0] pt-3 dark:border-[#1F2937]">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                      <History className="h-3.5 w-3.5" />
                      История ({editingEntry.history.length})
                    </div>
                    <div className="mt-2 max-h-52 space-y-2 overflow-y-auto text-[11px]">
                      {editingEntry.history.map((h) => (
                        <div
                          key={h.id}
                          className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2 dark:border-[#1F2937] dark:bg-[#0B0F17]"
                        >
                          <p className="font-mono text-[#2563EB] dark:text-[#60A5FA]">
                            {h.action} • {formatDate(h.createdAt)}
                          </p>
                          <p className="mt-0.5 text-[#475569] dark:text-[#CBD5E1]">{h.reason}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Projects Tab */}
        {activeTab === 'projects' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[16px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Память проектов ({projects.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowProjectForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-[13px] font-medium text-white hover:bg-[#1D4ED8]"
              >
                <Plus className="h-4 w-4" />
                Новый проект
              </button>
            </div>

            {showProjectForm && (
              <form
                onSubmit={(e) => void handleCreateProject(e)}
                className="grid grid-cols-1 gap-3 rounded-xl border border-[#E2E8F0] bg-white p-5 sm:grid-cols-2 dark:border-[#1F2937] dark:bg-[#111827]"
              >
                <input
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="Название проекта"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <input
                  value={projStage}
                  onChange={(e) => setProjStage(e.target.value)}
                  placeholder="Текущий этап (например: Stage 6)"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <textarea
                  value={projGoals}
                  onChange={(e) => setProjGoals(e.target.value)}
                  placeholder="Цели проекта"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] sm:col-span-2 dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <input
                  value={projStack}
                  onChange={(e) => setProjStack(e.target.value)}
                  placeholder="Стек (через запятую: React, Node, PostgreSQL)"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <input
                  value={projDecisions}
                  onChange={(e) => setProjDecisions(e.target.value)}
                  placeholder="Архитектурные решения (через запятую)"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <input
                  value={projDone}
                  onChange={(e) => setProjDone(e.target.value)}
                  placeholder="Выполненные задачи (через запятую)"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <input
                  value={projRemaining}
                  onChange={(e) => setProjRemaining(e.target.value)}
                  placeholder="Оставшиеся задачи (через запятую)"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <input
                  value={projConstraints}
                  onChange={(e) => setProjConstraints(e.target.value)}
                  placeholder="Важные ограничения (через запятую)"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13px] sm:col-span-2 dark:border-[#1F2937] dark:bg-[#0B0F17]"
                />
                <div className="flex justify-end gap-2 sm:col-span-2">
                  <button
                    type="button"
                    onClick={() => setShowProjectForm(false)}
                    className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-[12px] dark:border-[#1F2937]"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-[12px] font-medium text-white"
                  >
                    Создать проект
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1F2937] dark:bg-[#111827]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <FolderKanban className="h-4 w-4 text-[#2563EB]" />
                        <h3 className="font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                          {p.name}
                        </h3>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                        Этап: {p.currentStage || '—'} • записей: {p.entryCount ?? 0}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void clearProjectMemories(p.id).then((cnt) => {
                            setNotice(`Очищено записей проекта «${p.name}»: ${cnt}.`);
                            void loadAll();
                          })
                        }
                        className="rounded border border-[#E2E8F0] px-2 py-1 text-[11px] text-[#475569] hover:bg-[#F1F5F9] dark:border-[#334155] dark:text-[#CBD5E1]"
                      >
                        Очистить записи
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void deleteMemoryProject(p.id).then(() => {
                            setNotice(`Проект «${p.name}» и его память удалены.`);
                            void loadAll();
                          })
                        }
                        className="rounded border border-red-200 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 dark:border-red-900/60"
                      >
                        Удалить
                      </button>
                    </div>
                  </div>
                  {p.goals && <p className="text-[13px] text-[#334155] dark:text-[#CBD5E1]">{p.goals}</p>}
                  {p.techStack.length > 0 && (
                    <p className="text-[12px] text-[#475569] dark:text-[#94A3B8]">
                      <span className="font-medium">Стек:</span> {p.techStack.join(', ')}
                    </p>
                  )}
                  {p.constraints.length > 0 && (
                    <p className="text-[12px] text-amber-800 dark:text-amber-300">
                      <span className="font-medium">Ограничения:</span> {p.constraints.join('; ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Conflicts Tab */}
        {activeTab === 'conflicts' && (
          <div className="space-y-3">
            {contradictions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center text-[13px] text-[#64748B] dark:border-[#334155] dark:bg-[#111827] dark:text-[#94A3B8]">
                Противоречий в памяти не обнаружено.
              </div>
            ) : (
              contradictions.map((c) => (
                <div
                  key={c.id}
                  className="space-y-3 rounded-xl border border-amber-200 bg-white p-5 dark:border-amber-900/60 dark:bg-[#111827]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span className="text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {c.topic}
                      </span>
                    </div>
                    <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[10px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                      {c.status}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#475569] dark:text-[#CBD5E1]">{c.reason}</p>
                  {c.status === 'open' && (
                    <div className="space-y-2">
                      <input
                        value={conflictNotes[c.id] ?? ''}
                        onChange={(e) =>
                          setConflictNotes((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        placeholder="Обоснование решения..."
                        className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-[12px] dark:border-[#1F2937] dark:bg-[#0B0F17]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleResolveContradiction(c.id, 'keep_a')}
                          className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-[12px] text-white dark:bg-[#2563EB]"
                        >
                          Оставить A
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResolveContradiction(c.id, 'keep_b')}
                          className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-[12px] text-white dark:bg-[#2563EB]"
                        >
                          Оставить B
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResolveContradiction(c.id, 'keep_both')}
                          className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-[12px] dark:border-[#334155]"
                        >
                          Оставить обе
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Privacy Tab */}
        {activeTab === 'privacy' && settings && (
          <div className="space-y-5 rounded-xl border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
            <h2 className="font-display text-[16px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              Приватность, согласие и управление памятью
            </h2>
            <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
              <div className="rounded-lg border border-[#E2E8F0] p-3 dark:border-[#1F2937]">
                <p className="font-medium">Согласие пользователя</p>
                <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                  {settings.consentAcceptedAt ? formatDate(settings.consentAcceptedAt) : 'Не выдано'}
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3 dark:border-[#1F2937]">
                <p className="font-medium">Срок временной памяти (TTL)</p>
                <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                  {settings.defaultTtlHours} ч.
                </p>
              </div>
            </div>

            <div>
              <p className="mb-2 text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                Разрешённые категории памяти:
              </p>
              <div className="flex flex-wrap gap-2">
                {ALL_MEMORY_CATEGORIES.map((cat) => {
                  const enabled = settings.enabledCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => void handleToggleCategory(cat)}
                      className={`rounded-md border px-3 py-1.5 text-[12px] font-medium ${
                        enabled
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-blue-950/40 dark:text-blue-300'
                          : 'border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]'
                      }`}
                    >
                      {CATEGORY_LABELS[cat]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937]">
              {!confirmClearAll ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-[13px] font-medium text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  Очистить всю память аккаунта
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[13px] text-red-700 dark:text-red-300">
                    Удалить все записи, проекты, историю и кэш без возможности восстановления?
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClearAllMemory()}
                    className="rounded-lg bg-red-600 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-red-700"
                  >
                    Да, удалить всё
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-[12px] dark:border-[#334155]"
                  >
                    Отмена
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
