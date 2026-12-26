import { useEffect, useState } from 'react';
import { KeyRound, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { AuthSessionDTO, BootstrapStatusDTO } from '../../shared/types.ts';
import {
  ApiClientError,
  bootstrapOwner,
  confirmPasswordReset,
  fetchBootstrapStatus,
  loginAccount,
  registerAccount,
  requestPasswordReset,
} from '../lib/api.ts';
import { XqelonLogo } from './XqelonLogo.tsx';
import { RoadmapFooter } from './RoadmapFooter.tsx';

type AuthMode = 'login' | 'register' | 'recovery' | 'bootstrap';

interface AuthScreenProps {
  isDark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSessionDTO) => void;
  onOpenStage: (stageNumber: number) => void;
}

export function AuthScreen({
  isDark,
  onToggleTheme,
  onAuthenticated,
  onOpenStage,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatusDTO | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchBootstrapStatus()
      .then((status) => {
        setBootstrapStatus(status);
      })
      .catch(() => {
        // Keep login available even if bootstrap status check momentarily fails.
      });
  }, []);

  const resetMessages = () => {
    setError(null);
    setInfoMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      if (mode === 'login') {
        const session = await loginAccount({ email, password });
        onAuthenticated(session);
        return;
      }

      if (mode === 'register') {
        const session = await registerAccount({ email, password, displayName });
        onAuthenticated(session);
        return;
      }

      if (mode === 'bootstrap') {
        const session = await bootstrapOwner({
          email,
          password,
          displayName,
          setupKey: setupKey.trim() || undefined,
        });
        onAuthenticated(session);
        return;
      }

      if (mode === 'recovery') {
        if (resetToken.trim()) {
          await confirmPasswordReset({ token: resetToken.trim(), newPassword });
          setInfoMessage('Пароль успешно обновлён. Теперь выполните вход с новым паролем.');
          setResetToken('');
          setNewPassword('');
          setMode('login');
        } else {
          const res = await requestPasswordReset(email);
          setInfoMessage(res.message);
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.details) {
        const firstDetail = Object.values(err.details)[0];
        setError(firstDetail || err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Произошла ошибка. Попробуйте снова.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B0F17] dark:text-[#F1F5F9]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#E2E8F0] px-4 sm:px-6 dark:border-[#1F2937]">
        <XqelonLogo size={26} />
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={isDark ? 'Включить светлую тему' : 'Включить тёмную тему'}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-[#475569] transition-colors hover:bg-[#E2E8F0]/60 dark:text-[#CBD5E1] dark:hover:bg-[#182235]"
        >
          {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-2 text-center">
            <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-[#F1F5F9] text-balance">
              {mode === 'login' && 'Вход в XQELON AI'}
              {mode === 'register' && 'Регистрация аккаунта'}
              {mode === 'recovery' && 'Восстановление доступа'}
              {mode === 'bootstrap' && 'Первоначальная настройка OWNER'}
            </h1>
            <p className="text-[13px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              {mode === 'login' && 'Личные разговоры, настройки и профиль изолированы для каждого пользователя.'}
              {mode === 'register' && 'Новым аккаунтам автоматически присваивается роль USER.'}
              {mode === 'recovery' && 'Запросите сброс или введите одноразовый токен восстановления.'}
              {mode === 'bootstrap' &&
                'Защищённая одноразовая процедура. После создания OWNER повторный вызов блокируется.'}
            </p>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 dark:border-[#1F2937] dark:bg-[#111827]">
            {/* Mode switcher */}
            <div className="mb-5 grid grid-cols-3 gap-1 rounded-xl bg-[#F1F5F9] p-1 dark:bg-[#0B0F17]">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('login');
                }}
                className={`rounded-lg px-2 py-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#182235] dark:text-[#F1F5F9]'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]'
                }`}
              >
                Вход
              </button>
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('register');
                }}
                className={`rounded-lg px-2 py-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#182235] dark:text-[#F1F5F9]'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]'
                }`}
              >
                Регистрация
              </button>
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('recovery');
                }}
                className={`rounded-lg px-2 py-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'recovery'
                    ? 'bg-white text-[#0F172A] shadow-sm dark:bg-[#182235] dark:text-[#F1F5F9]'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F1F5F9]'
                }`}
              >
                Сброс
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                {error}
              </div>
            )}

            {infoMessage && (
              <div className="mb-4 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-[13px] text-[#1E40AF] dark:border-[#1E3A8A] dark:bg-[#172554]/50 dark:text-[#93C5FD]">
                {infoMessage}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {(mode === 'register' || mode === 'bootstrap') && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-display-name"
                    className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    Имя пользователя
                  </label>
                  <input
                    id="auth-display-name"
                    type="text"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Например, Алексей"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
                  />
                </div>
              )}

              {(mode !== 'recovery' || !resetToken.trim()) && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-email"
                    className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required={mode !== 'recovery' || !resetToken.trim()}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@example.com"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
                  />
                </div>
              )}

              {mode !== 'recovery' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    Пароль
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={mode === 'login' ? 1 : 8}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'login' ? 'Введите пароль' : 'Минимум 8 символов'}
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
                  />
                </div>
              )}

              {mode === 'bootstrap' && bootstrapStatus?.setupKeyMissingInProduction && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  В production-режиме переменная <code className="font-mono">XQELON_OWNER_SETUP_KEY</code> не задана — сервер отклонит создание OWNER до её настройки.
                </div>
              )}

              {mode === 'bootstrap' && bootstrapStatus?.requiresSetupKey && !bootstrapStatus?.setupKeyMissingInProduction && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-setup-key"
                    className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                  >
                    Ключ первоначальной настройки (XQELON_OWNER_SETUP_KEY)
                  </label>
                  <input
                    id="auth-setup-key"
                    type="password"
                    required
                    value={setupKey}
                    onChange={(e) => setSetupKey(e.target.value)}
                    placeholder="Введите серверный ключ"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
                  />
                </div>
              )}

              {mode === 'recovery' && (
                <>
                  <div className="space-y-1.5 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937]">
                    <label
                      htmlFor="auth-reset-token"
                      className="block text-[12px] font-medium text-[#64748B] dark:text-[#94A3B8]"
                    >
                      Если у вас уже есть одноразовый токен восстановления
                    </label>
                    <input
                      id="auth-reset-token"
                      type="text"
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Токен (необязательно для запроса)"
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-[13px] font-mono text-[#0F172A] placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
                    />
                  </div>
                  {resetToken.trim() && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="auth-new-password"
                        className="block text-[13px] font-medium text-[#0F172A] dark:text-[#F1F5F9]"
                      >
                        Новый пароль
                      </label>
                      <input
                        id="auth-new-password"
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Минимум 8 символов"
                        className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-[14px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9]"
                      />
                    </div>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-[14px] font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
              >
                {mode === 'bootstrap' ? (
                  <ShieldCheck className="h-4 w-4" />
                ) : mode === 'recovery' ? (
                  <KeyRound className="h-4 w-4" />
                ) : null}
                {loading
                  ? 'Выполняется...'
                  : mode === 'login'
                    ? 'Войти'
                    : mode === 'register'
                      ? 'Создать аккаунт'
                      : mode === 'bootstrap'
                        ? 'Создать аккаунт OWNER'
                        : resetToken.trim()
                          ? 'Сохранить новый пароль'
                          : 'Запросить восстановление'}
              </button>
            </form>
          </div>

          {bootstrapStatus && !bootstrapStatus.ownerExists && mode !== 'bootstrap' && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('bootstrap');
                }}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#2563EB] underline underline-offset-4 hover:text-[#1D4ED8] dark:text-[#60A5FA]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Первоначальная настройка аккаунта OWNER (однократно)
              </button>
            </div>
          )}
        </div>
      </main>

      <RoadmapFooter onOpenStage={onOpenStage} />
    </div>
  );
}
