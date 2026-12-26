import { useMemo, useState } from 'react';
import {
  Brain,
  Check,
  Cpu,
  Layers,
  MessageSquare,
  MessageSquarePlus,
  Network,
  Pencil,
  Route,
  Search,
  Settings,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ConversationDTO } from '../../shared/types.ts';
import { XqelonLogo } from './XqelonLogo.tsx';

export type WorkspaceView = 'chat' | 'ai-core' | 'models' | 'multi-ai' | 'memory' | 'architecture';

interface SidebarProps {
  conversations: ConversationDTO[];
  activeConversationId: string | null;
  activeView: WorkspaceView;
  searchQuery: string;
  isLoading: boolean;
  isOpenMobile: boolean;
  displayName: string;
  userRole: string;
  onSearchChange: (q: string) => void;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onChangeView: (view: WorkspaceView) => void;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
  onCloseMobile: () => void;
}

function isSameCalendarDay(isoDate: string, refDate: Date): boolean {
  const date = new Date(isoDate);
  return (
    date.getFullYear() === refDate.getFullYear() &&
    date.getMonth() === refDate.getMonth() &&
    date.getDate() === refDate.getDate()
  );
}

export function Sidebar({
  conversations,
  activeConversationId,
  activeView,
  searchQuery,
  isLoading,
  isOpenMobile,
  displayName,
  userRole,
  onSearchChange,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onChangeView,
  onOpenSettings,
  onOpenProfile,
  onCloseMobile,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const grouped = useMemo(() => {
    const now = new Date();
    const today: ConversationDTO[] = [];
    const earlier: ConversationDTO[] = [];
    for (const conv of conversations) {
      if (isSameCalendarDay(conv.updatedAt, now)) {
        today.push(conv);
      } else {
        earlier.push(conv);
      }
    }
    return { today, earlier };
  }, [conversations]);

  const startRename = (conv: ConversationDTO) => {
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const commitRename = async (id: string) => {
    const trimmed = editingTitle.trim();
    setEditingId(null);
    if (trimmed) {
      await onRenameConversation(id, trimmed);
    }
  };

  const renderGroup = (label: string, items: ConversationDTO[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1">
        <p className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
          {label}
        </p>
        {items.map((conv) => {
          const isActive = activeView === 'chat' && conv.id === activeConversationId;
          const isEditing = editingId === conv.id;

          if (isEditing) {
            return (
              <div
                key={conv.id}
                className="flex items-center gap-1 rounded-lg border border-[#2563EB] bg-white px-2 py-1.5 dark:bg-[#111827]"
              >
                <input
                  type="text"
                  autoFocus
                  value={editingTitle}
                  maxLength={120}
                  onChange={(e) => setEditingTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitRename(conv.id);
                    if (e.key === 'Escape') setEditingId(null);
                  }}
                  aria-label="Новое название чата"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#0F172A] focus:outline-none dark:text-[#F1F5F9]"
                />
                <button
                  type="button"
                  onClick={() => void commitRename(conv.id)}
                  aria-label="Сохранить название"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#2563EB] hover:bg-[#EFF6FF] dark:hover:bg-[#1E293B]"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  aria-label="Отменить переименование"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          }

          return (
            <div
              key={conv.id}
              className={`group flex items-center gap-1 rounded-lg transition-colors duration-150 ${
                isActive
                  ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
                  : 'text-[#334155] hover:bg-[#E2E8F0]/45 dark:text-[#CBD5E1] dark:hover:bg-[#182235]/60'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onSelectConversation(conv.id);
                  onCloseMobile();
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2.5 text-left text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg"
              >
                <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
                <span className="truncate">{conv.title}</span>
              </button>
              <div className="flex shrink-0 items-center pr-1 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 transition-opacity duration-150">
                <button
                  type="button"
                  onClick={() => startRename(conv)}
                  aria-label={`Переименовать «${conv.title}»`}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-white hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#0B0F17] dark:hover:text-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteConversation(conv.id)}
                  aria-label={`Удалить «${conv.title}»`}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-red-50 hover:text-red-600 dark:text-[#94A3B8] dark:hover:bg-red-950/50 dark:hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const sidebarBody = (
    <div className="flex h-full flex-col bg-[#F1F5F9] dark:bg-[#0E1420] border-r border-[#E2E8F0] dark:border-[#1F2937]">
      <div className="flex h-14 shrink-0 items-center justify-between px-4 border-b border-[#E2E8F0]/80 dark:border-[#1F2937]/80">
        <XqelonLogo size={26} />
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Закрыть меню"
          className="flex h-10 w-10 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#E2E8F0]/60 lg:hidden dark:text-[#94A3B8] dark:hover:bg-[#182235]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="shrink-0 space-y-2.5 p-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-[13px] font-medium text-white transition-colors duration-150 hover:bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] dark:focus-visible:ring-offset-[#0E1420] whitespace-nowrap"
        >
          <MessageSquarePlus className="h-4 w-4 shrink-0" />
          Новый чат
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск по истории..."
            aria-label="Поиск по истории разговоров"
            className="w-full rounded-lg border border-[#E2E8F0] bg-white py-2 pl-8 pr-3 text-[13px] text-[#0F172A] placeholder-[#94A3B8] transition-colors focus:border-[#2563EB] focus:outline-none dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9] dark:placeholder-[#64748B] dark:focus:border-[#3B82F6]"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {isLoading ? (
          <div className="space-y-2 pt-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-9 rounded-lg bg-[#E2E8F0]/70 dark:bg-[#182235]"
              />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-2.5 pt-6 text-center">
            <p className="text-[13px] text-[#64748B] dark:text-[#94A3B8]">
              {searchQuery.trim()
                ? 'По вашему запросу чаты не найдены.'
                : 'История разговоров пока пуста.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {renderGroup('Сегодня', grouped.today)}
            {renderGroup('Ранее', grouped.earlier)}
          </div>
        )}
      </div>

      <div className="shrink-0 space-y-1 border-t border-[#E2E8F0] p-3 dark:border-[#1F2937]">
        <button
          type="button"
          onClick={() => {
            onChangeView('chat');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
            activeView === 'chat'
              ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
              : 'text-[#475569] hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60'
          }`}
        >
          <MessageSquare className="h-4 w-4 shrink-0" />
          Рабочий чат
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeView('ai-core');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
            activeView === 'ai-core'
              ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
              : 'text-[#475569] hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60'
          }`}
        >
          <Layers className="h-4 w-4 shrink-0" />
          Задачи AI Core
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeView('models');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
            activeView === 'models'
              ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
              : 'text-[#475569] hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60'
          }`}
        >
          <Route className="h-4 w-4 shrink-0" />
          Модели и Router
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeView('multi-ai');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
            activeView === 'multi-ai'
              ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
              : 'text-[#475569] hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60'
          }`}
        >
          <Network className="h-4 w-4 shrink-0" />
          Multi-AI System
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeView('memory');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
            activeView === 'memory'
              ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
              : 'text-[#475569] hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60'
          }`}
        >
          <Brain className="h-4 w-4 shrink-0" />
          Memory Manager
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeView('architecture');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
            activeView === 'architecture'
              ? 'bg-[#E2E8F0]/75 text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
              : 'text-[#475569] hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60'
          }`}
        >
          <Cpu className="h-4 w-4 shrink-0" />
          Архитектура AI
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[#475569] transition-colors duration-150 hover:bg-[#E2E8F0]/45 dark:text-[#94A3B8] dark:hover:bg-[#182235]/60 whitespace-nowrap"
        >
          <Settings className="h-4 w-4 shrink-0" />
          Настройки
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenProfile();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[#0F172A] transition-colors duration-150 hover:bg-[#E2E8F0]/60 dark:text-[#F1F5F9] dark:hover:bg-[#182235]/80 whitespace-nowrap"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <User className="h-4 w-4 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
            <span className="truncate">{displayName || 'Профиль'}</span>
          </span>
          <span className="shrink-0 font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            {userRole}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block lg:w-[272px] lg:shrink-0 h-full">{sidebarBody}</aside>

      {/* Mobile & tablet slide-over drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Закрыть боковую панель"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 h-full w-[280px] max-w-[85vw] shadow-xl">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}
