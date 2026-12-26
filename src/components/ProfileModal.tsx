import { useEffect, useState } from 'react';
import { LogOut, Shield, User, X } from 'lucide-react';
import type {
  ApiProviderConfigDTO,
  SystemLogDTO,
  UserAccountDTO,
  UserProfileDTO,
} from '../../shared/types.ts';
import {
  fetchAdminProviders,
  fetchAdminUsers,
  fetchSystemLogs,
  updateAdminUserRole,
  updateUserProfile,
} from '../lib/api.ts';

interface ProfileModalProps {
  isOpen: boolean;
  user: UserAccountDTO;
  onClose: () => void;
  onProfileUpdated: (profile: UserProfileDTO) => void;
  onLogout: () => Promise<void>;
}

const ROLE_LABELS: Record<UserAccountDTO['role'], string> = {
  USER: 'USER — Пользователь',
  ADMIN: 'ADMIN — Администратор',
  OWNER: 'OWNER — Владелец системы',
};

export function ProfileModal({
  isOpen,
  user,
  onClose,
  onProfileUpdated,
  onLogout,
}: ProfileModalProps) {
  const isPrivileged = user.role === 'ADMIN' || user.role === 'OWNER';
  const [tab, setTab] = useState<'profile' | 'admin'>('profile');

  const [displayName, setDisplayName] = useState(user.profile.displayName);
  const [bio, setBio] = useState(user.profile.bio);
  const [locale, setLocale] = useState<'ru' | 'en'>(user.profile.locale);
  const [avatarUrl, setAvatarUrl] = useState(user.profile.avatarUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [usersList, setUsersList] = useState<UserAccountDTO[]>([]);
  const [logs, setLogs] = useState<SystemLogDTO[]>([]);
  const [providers, setProviders] = useState<ApiProviderConfigDTO[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDisplayName(user.profile.displayName);
      setBio(user.profile.bio);
      setLocale(user.profile.locale);
      setAvatarUrl(user.profile.avatarUrl ?? '');
      setError(null);
      setSavedNotice(null);
      setTab('profile');
    }
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen || tab !== 'admin' || !isPrivileged) return;
    setLoadingAdmin(true);
    setError(null);
    Promise.all([fetchAdminUsers(), fetchSystemLogs(40), fetchAdminProviders()])
      .then(([u, l, p]) => {
        setUsersList(u);
        setLogs(l);
        setProviders(p);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Не удалось загрузить данные управления.');
      })
      .finally(() => setLoadingAdmin(false));
  }, [isOpen, tab, isPrivileged]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await updateUserProfile({
        displayName,
        bio,
        locale,
        avatarUrl: avatarUrl.trim() || null,
      });
      onProfileUpdated(updated);
      setSavedNotice('Профиль сохранён.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить профиль.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeUserRole = async (targetId: string, nextRole: 'USER' | 'ADMIN') => {
    setError(null);
    try {
      const updated = await updateAdminUserRole(targetId, nextRole);
      setUsersList((prev) => prev.map((u) => (u.id === targetId ? updated : u)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось изменить роль.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <button
        type="button"
        aria-label="Закрыть профиль"
        onClick={onClose}
        className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-[1px]"
      />

      <div className="relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-[#1F2937] dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4 dark:border-[#1F2937]">
          <div className="min-w-0">
            <h2
              id="profile-modal-title"
              className="font-display text-[17px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]"
            >
              Профиль пользователя
            </h2>
            <p className="truncate text-[12px] text-[#64748B] dark:text-[#94A3B8]">
              {user.email} · {ROLE_LABELS[user.role]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно профиля"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#182235]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {isPrivileged && (
          <div className="flex items-center gap-1 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-2 dark:border-[#1F2937] dark:bg-[#0B0F17]">
            <button
              type="button"
              onClick={() => setTab('profile')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                tab === 'profile'
                  ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#182235] dark:text-[#F1F5F9]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Личные данные
            </button>
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                tab === 'admin'
                  ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#182235] dark:text-[#F1F5F9]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              Управление и логи
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}
          {savedNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-[13px] text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              {savedNotice}
            </div>
          )}

          {tab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-name"
                  className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  Отображаемое имя
                </label>
                <input
                  id="profile-name"
                  type="text"
                  required
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-bio"
                  className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                >
                  О себе
                </label>
                <textarea
                  id="profile-bio"
                  rows={3}
                  maxLength={500}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Краткое описание роли или задач"
                  className="w-full resize-none rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-locale"
                    className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    Язык профиля
                  </label>
                  <select
                    id="profile-locale"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value as 'ru' | 'en')}
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
                  >
                    <option value="ru">Русский</option>
                    <option value="en">English</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-avatar"
                    className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    URL аватара (необязательно)
                  </label>
                  <input
                    id="profile-avatar"
                    type="url"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-4 text-[12px] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8] tabular-nums">
                <div>
                  <p>Создан</p>
                  <p className="mt-0.5 text-[#0F172A] dark:text-[#F1F5F9]">
                    {new Date(user.createdAt).toLocaleString('ru-RU')}
                  </p>
                </div>
                <div>
                  <p>Последний вход</p>
                  <p className="mt-0.5 text-[#0F172A] dark:text-[#F1F5F9]">
                    {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('ru-RU') : '—'}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#0F172A] px-5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
                >
                  {saving ? 'Сохранение...' : 'Сохранить профиль'}
                </button>
              </div>
            </form>
          ) : loadingAdmin ? (
            <div className="space-y-3">
              <div className="h-24 rounded-lg bg-[#E2E8F0]/60 dark:bg-[#182235]" />
              <div className="h-32 rounded-lg bg-[#E2E8F0]/60 dark:bg-[#182235]" />
            </div>
          ) : (
            <div className="space-y-6">
              <section className="space-y-2">
                <h3 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  Пользователи ({usersList.length})
                </h3>
                <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-[#1F2937]">
                  <table className="w-full min-w-[460px] text-left text-[12px]">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[#64748B] dark:border-[#1F2937] dark:text-[#94A3B8]">
                        <th className="px-3 py-2 font-medium">Email</th>
                        <th className="px-3 py-2 font-medium">Имя</th>
                        <th className="px-3 py-2 font-medium">Роль</th>
                        {user.role === 'OWNER' && (
                          <th className="px-3 py-2 font-medium">Управление</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F2937]">
                      {usersList.map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-3 py-2 text-[#0F172A] dark:text-[#F1F5F9]">
                            {entry.email}
                          </td>
                          <td className="px-3 py-2 text-[#475569] dark:text-[#CBD5E1]">
                            {entry.profile.displayName}
                          </td>
                          <td className="px-3 py-2 font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                            {entry.role}
                          </td>
                          {user.role === 'OWNER' && (
                            <td className="px-3 py-2">
                              {entry.role === 'OWNER' ? (
                                <span className="text-[#64748B] dark:text-[#94A3B8]">Защищена</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleChangeUserRole(
                                      entry.id,
                                      entry.role === 'ADMIN' ? 'USER' : 'ADMIN',
                                    )
                                  }
                                  className="font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                                >
                                  Сделать {entry.role === 'ADMIN' ? 'USER' : 'ADMIN'}
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  Провайдеры Hybrid Multi-AI ({providers.length})
                </h3>
                <div className="divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#1F2937]">
                  {providers.map((p) => (
                    <div key={p.id} className="flex items-center justify-between px-3 py-2 text-[12px]">
                      <div>
                        <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                          {p.name}
                        </span>
                        <span className="ml-2 text-[#64748B] dark:text-[#94A3B8]">
                          · {p.providerKind === 'internal_core' ? 'Собственное ядро' : p.officialApiType}
                        </span>
                      </div>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">
                        {p.keyConfigured ? 'Ключ задан' : p.envKeyName ? 'Нет ключа' : 'Этап 4+'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="font-display text-[14px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  Системные логи ({logs.length})
                </h3>
                <div className="max-h-48 overflow-y-auto divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] dark:divide-[#1F2937] dark:border-[#1F2937]">
                  {logs.length === 0 ? (
                    <p className="px-3 py-4 text-center text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                      Записей пока нет.
                    </p>
                  ) : (
                    logs.map((entry) => (
                      <div key={entry.id} className="px-3 py-2 text-[12px]">
                        <div className="flex items-center justify-between gap-2 text-[#64748B] dark:text-[#94A3B8]">
                          <span className="font-mono uppercase text-[10px]">
                            {entry.level} · {entry.category}
                          </span>
                          <span className="tabular-nums">
                            {new Date(entry.createdAt).toLocaleTimeString('ru-RU')}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[#0F172A] dark:text-[#F1F5F9]">{entry.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#E2E8F0] px-6 py-3.5 dark:border-[#1F2937]">
          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3.5 py-2 text-[13px] font-medium text-red-700 transition-colors hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            Выйти из аккаунта
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-[13px] font-medium text-[#475569] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#182235]"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
