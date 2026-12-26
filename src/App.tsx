/**
 * XQELON AI — Stage 2 Workspace (Backend, PostgreSQL, Auth & RBAC)
 */

import { useCallback, useEffect, useState } from 'react';
import { Menu, Moon, Settings, Sun, User } from 'lucide-react';
import type {
  AuthSessionDTO,
  ConversationDTO,
  ConversationDetailDTO,
  ThemePreference,
  UserAccountDTO,
  UserProfileDTO,
  UserSettingsDTO,
} from '../shared/types.ts';
import type { UpdateSettingsInput } from '../shared/validation.ts';
import {
  clearAllConversations,
  createConversation,
  deleteConversation,
  fetchConversation,
  fetchConversations,
  fetchCurrentUser,
  fetchSettings,
  logoutAccount,
  postUserMessage,
  renameConversation,
  setUnauthorizedHandler,
  updateSettings,
} from './lib/api.ts';
import { useTheme } from './hooks/useTheme.ts';
import { Sidebar, type WorkspaceView } from './components/Sidebar.tsx';
import { ChatView } from './components/ChatView.tsx';
import { AICoreView } from './components/AICoreView.tsx';
import { ModelRouterView } from './components/ModelRouterView.tsx';
import { MultiAIView } from './components/MultiAIView.tsx';
import { MemoryManagerView } from './components/MemoryManagerView.tsx';
import { ArchitectureView } from './components/ArchitectureView.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { RoadmapFooter } from './components/RoadmapFooter.tsx';
import { RoadmapModal } from './components/RoadmapModal.tsx';
import { CURRENT_STAGE_NUMBER } from '../shared/roadmap.ts';

const EMPTY_SETTINGS: UserSettingsDTO = {
  userId: '',
  displayName: 'Пользователь',
  theme: 'system',
  preferredLanguage: 'ru',
  compactMode: false,
  defaultRoutingStrategy: 'single',
  updatedAt: new Date().toISOString(),
};

export default function App() {
  const {
    preference: themePreference,
    isDark,
    setPreference: setThemePreference,
    toggleLightDark,
  } = useTheme();

  const [authUser, setAuthUser] = useState<UserAccountDTO | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [selectedStageNumber, setSelectedStageNumber] = useState(CURRENT_STAGE_NUMBER);

  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConversation, setActiveConversation] = useState<ConversationDetailDTO | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [settings, setSettings] = useState<UserSettingsDTO>(EMPTY_SETTINGS);

  const [loadingList, setLoadingList] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const resetClientWorkspace = useCallback(() => {
    setAuthUser(null);
    setConversations([]);
    setActiveConversation(null);
    setSettings(EMPTY_SETTINGS);
    setProfileOpen(false);
    setSettingsOpen(false);
    setActiveView('chat');
    setSearchQuery('');
    setGlobalError(null);
    setSendError(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetClientWorkspace();
    });
    return () => setUnauthorizedHandler(null);
  }, [resetClientWorkspace]);

  // Restore server-backed HttpOnly cookie session on page reload.
  useEffect(() => {
    let active = true;
    fetchCurrentUser()
      .then((user) => {
        if (!active) return;
        setAuthUser(user);
      })
      .catch(() => {
        if (!active) return;
        setAuthUser(null);
      })
      .finally(() => {
        if (!active) return;
        setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadConversations = useCallback(
    async (query?: string) => {
      if (!authUser) return;
      setLoadingList(true);
      try {
        const items = await fetchConversations(query);
        setConversations(items);
      } catch (err) {
        setGlobalError(
          err instanceof Error ? err.message : 'Не удалось загрузить историю разговоров.',
        );
      } finally {
        setLoadingList(false);
      }
    },
    [authUser],
  );

  useEffect(() => {
    if (!authUser) return;
    void loadConversations();
    fetchSettings()
      .then((loaded) => {
        setSettings(loaded);
      })
      .catch(() => {
        // Keep defaults if settings fetch transiently fails.
      });
  }, [authUser, loadConversations]);

  useEffect(() => {
    if (!authUser) return;
    const timer = window.setTimeout(() => {
      void loadConversations(searchQuery);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [authUser, searchQuery, loadConversations]);

  const handleAuthenticated = (session: AuthSessionDTO) => {
    setAuthUser(session.user);
    setGlobalError(null);
    setSendError(null);
    setActiveView('chat');
  };

  const handleLogout = async () => {
    await logoutAccount();
    resetClientWorkspace();
  };

  const handleProfileUpdated = (profile: UserProfileDTO) => {
    setAuthUser((prev) => (prev ? { ...prev, profile } : prev));
    setSettings((prev) => ({ ...prev, displayName: profile.displayName }));
  };

  const handleSelectConversation = async (id: string) => {
    setActiveView('chat');
    setSendError(null);
    setGlobalError(null);
    try {
      const detail = await fetchConversation(id);
      setActiveConversation(detail);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось открыть разговор.');
    }
  };

  const handleNewChat = () => {
    setActiveView('chat');
    setActiveConversation(null);
    setSendError(null);
    setGlobalError(null);
  };

  const handleSendMessage = async (content: string) => {
    setIsSending(true);
    setSendError(null);
    try {
      let targetConversationId = activeConversation?.id;

      if (!targetConversationId) {
        const created = await createConversation();
        targetConversationId = created.id;
        setActiveConversation(created);
      }

      const result = await postUserMessage(targetConversationId, content);

      setActiveConversation((prev) => {
        if (!prev || prev.id !== targetConversationId) {
          return {
            ...result.conversation,
            messages: [result.message],
          };
        }
        return {
          ...prev,
          title: result.conversation.title,
          updatedAt: result.conversation.updatedAt,
          messageCount: result.conversation.messageCount,
          lastMessagePreview: result.conversation.lastMessagePreview,
          messages: [...prev.messages, result.message],
        };
      });

      await loadConversations(searchQuery);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Не удалось отправить сообщение.');
    } finally {
      setIsSending(false);
    }
  };

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      const updated = await renameConversation(id, title);
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setActiveConversation((prev) =>
        prev && prev.id === id ? { ...prev, title: updated.title } : prev,
      );
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось переименовать разговор.');
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      setActiveConversation((prev) => (prev && prev.id === id ? null : prev));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось удалить разговор.');
    }
  };

  const handleSaveSettings = async (patch: UpdateSettingsInput) => {
    const updated = await updateSettings(patch);
    setSettings(updated);
    if (patch.theme) {
      setThemePreference(patch.theme);
    }
  };

  const handleThemeQuickToggle = () => {
    const next: ThemePreference = isDark ? 'light' : 'dark';
    toggleLightDark();
    if (authUser) {
      void updateSettings({ theme: next })
        .then((updated) => setSettings(updated))
        .catch(() => {
          // Local theme switch already applied.
        });
    }
  };

  const handleExportHistory = async () => {
    try {
      const detailed = await Promise.all(conversations.map((c) => fetchConversation(c.id)));
      const blob = new Blob(
        [
          JSON.stringify(
            { exportedAt: new Date().toISOString(), user: authUser?.email, conversations: detailed },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `xqelon-ai-history-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось экспортировать историю.');
    }
  };

  const handleClearHistory = async () => {
    try {
      await clearAllConversations();
      setConversations([]);
      setActiveConversation(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось очистить историю.');
    }
  };

  const openStage = (stageNumber: number) => {
    setSelectedStageNumber(stageNumber);
    setRoadmapOpen(true);
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[#F8FAFC] text-[#475569] dark:bg-[#0B0F17] dark:text-[#94A3B8]">
        <div className="flex items-center gap-3 text-[14px] font-medium">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#CBD5E1] border-t-[#2563EB] dark:border-[#334155] dark:border-t-[#60A5FA]" />
          Проверка сессии XQELON AI...
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <>
        <AuthScreen
          isDark={isDark}
          onToggleTheme={handleThemeQuickToggle}
          onAuthenticated={handleAuthenticated}
          onOpenStage={openStage}
        />
        <RoadmapModal
          isOpen={roadmapOpen}
          selectedStageNumber={selectedStageNumber}
          onSelectStage={setSelectedStageNumber}
          onClose={() => setRoadmapOpen(false)}
        />
      </>
    );
  }

  const headerTitle =
    activeView === 'architecture'
      ? 'Архитектура AI Core'
      : activeView === 'ai-core'
        ? 'Задачи Own AI Core'
        : activeView === 'models'
          ? 'Модели и AI Model Router'
          : activeView === 'multi-ai'
            ? 'Multi-AI System'
            : activeView === 'memory'
              ? 'Memory Manager'
              : activeConversation?.title ?? 'Новый чат';

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B0F17] dark:text-[#F1F5F9]">
      <Sidebar
        conversations={conversations}
        activeConversationId={activeConversation?.id ?? null}
        activeView={activeView}
        searchQuery={searchQuery}
        isLoading={loadingList}
        isOpenMobile={sidebarOpenMobile}
        displayName={authUser.profile.displayName}
        userRole={authUser.role}
        onSearchChange={setSearchQuery}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onChangeView={(view) => {
          setActiveView(view);
          setGlobalError(null);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenProfile={() => setProfileOpen(true)}
        onCloseMobile={() => setSidebarOpenMobile(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-[#F8FAFC]/90 px-4 backdrop-blur-sm sm:px-6 dark:border-[#1F2937] dark:bg-[#0B0F17]/90">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpenMobile(true)}
              aria-label="Открыть меню"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#475569] transition-colors hover:bg-[#E2E8F0]/60 lg:hidden dark:text-[#CBD5E1] dark:hover:bg-[#182235]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="truncate font-display text-[15px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              {headerTitle}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleThemeQuickToggle}
              aria-label={isDark ? 'Включить светлую тему' : 'Включить тёмную тему'}
              title={isDark ? 'Светлая тема' : 'Тёмная тема'}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#475569] transition-colors hover:bg-[#E2E8F0]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] dark:text-[#CBD5E1] dark:hover:bg-[#182235]"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:hover:bg-[#182235] whitespace-nowrap shrink-0"
            >
              <User className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{authUser.profile.displayName}</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Настройки"
              title="Настройки"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A] transition-colors hover:bg-[#F1F5F9] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:hover:bg-[#182235] shrink-0"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {globalError && (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-[13px] text-red-700 sm:px-6 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="shrink-0 text-[12px] font-medium underline underline-offset-2"
            >
              Закрыть
            </button>
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-hidden">
          {activeView === 'chat' ? (
            <ChatView
              conversation={activeConversation}
              compactMode={settings.compactMode}
              defaultRoutingStrategy={settings.defaultRoutingStrategy}
              isSending={isSending}
              sendError={sendError}
              onSendMessage={handleSendMessage}
              onDismissError={() => setSendError(null)}
              onOpenArchitecture={() => setActiveView('architecture')}
            />
          ) : activeView === 'ai-core' ? (
            <AICoreView
              conversations={conversations}
              isAdminOrOwner={authUser.role === 'ADMIN' || authUser.role === 'OWNER'}
            />
          ) : activeView === 'models' ? (
            <ModelRouterView
              isAdminOrOwner={authUser.role === 'ADMIN' || authUser.role === 'OWNER'}
            />
          ) : activeView === 'multi-ai' ? (
            <MultiAIView
              isAdminOrOwner={authUser.role === 'ADMIN' || authUser.role === 'OWNER'}
            />
          ) : activeView === 'memory' ? (
            <MemoryManagerView conversations={conversations} />
          ) : (
            <ArchitectureView />
          )}
        </main>

        <RoadmapFooter onOpenStage={openStage} />
      </div>

      <ProfileModal
        isOpen={profileOpen}
        user={authUser}
        onClose={() => setProfileOpen(false)}
        onProfileUpdated={handleProfileUpdated}
        onLogout={handleLogout}
      />

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        themePreference={themePreference}
        conversationCount={conversations.length}
        onClose={() => setSettingsOpen(false)}
        onSaveSettings={handleSaveSettings}
        onChangeTheme={setThemePreference}
        onExportHistory={handleExportHistory}
        onClearHistory={handleClearHistory}
      />

      <RoadmapModal
        isOpen={roadmapOpen}
        selectedStageNumber={selectedStageNumber}
        onSelectStage={setSelectedStageNumber}
        onClose={() => setRoadmapOpen(false)}
      />
    </div>
  );
}
