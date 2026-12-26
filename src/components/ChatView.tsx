import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, Copy, Info } from 'lucide-react';
import { LIMITS } from '../../shared/constants.ts';
import type { ConversationDetailDTO, RoutingStrategy } from '../../shared/types.ts';
import { XqelonLogo } from './XqelonLogo.tsx';

interface ChatViewProps {
  conversation: ConversationDetailDTO | null;
  compactMode: boolean;
  defaultRoutingStrategy: RoutingStrategy;
  isSending: boolean;
  sendError: string | null;
  onSendMessage: (content: string) => Promise<void>;
  onDismissError: () => void;
  onOpenArchitecture: () => void;
}

const STARTER_PROMPTS = [
  'Спроектируй схему авторизации и ролей для этапа 2 XQELON AI',
  'Опиши стратегию резервного переключения между Gemini, OpenAI и Anthropic',
  'Составь список проверок безопасности перед подключением PostgreSQL',
];

const STRATEGY_LABELS: Record<RoutingStrategy, string> = {
  single: 'Одна модель',
  failover: 'Резервное переключение',
  parallel: 'Параллельный запуск',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function ChatView({
  conversation,
  compactMode,
  defaultRoutingStrategy,
  isSending,
  sendError,
  onSendMessage,
  onDismissError,
  onOpenArchitecture,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const messages = conversation?.messages ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, conversation?.id]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || isSending) return;
    setDraft('');
    await onSendMessage(trimmed);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  const isEmpty = messages.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        {isEmpty ? (
          <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center py-10 text-center">
            <div className="mb-6">
              <XqelonLogo size={44} showWordmark={false} />
            </div>
            <h1 className="font-display text-[clamp(1.75rem,3vw,2.5rem)] font-semibold tracking-[-0.02em] text-[#0F172A] dark:text-[#F1F5F9] text-balance">
              Чем мы займёмся сегодня?
            </h1>
            <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Рабочее пространство XQELON AI готово к приёму и сохранению диалогов через REST API.
              Генерация ответов будет подключена на этапе 2 вместе с адаптерами официальных ИИ-моделей.
            </p>

            <div className="mt-8 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-3 text-left">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setDraft(prompt);
                    textareaRef.current?.focus();
                  }}
                  className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-[13px] leading-snug text-[#334155] transition-colors duration-150 hover:border-[#CBD5E1] hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#CBD5E1] dark:hover:border-[#334155] dark:hover:bg-[#182235]"
                >
                  <span>{prompt}</span>
                </button>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[12px] text-[#64748B] dark:text-[#94A3B8]">
              <span>Стратегия по умолчанию: {STRATEGY_LABELS[defaultRoutingStrategy]}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onOpenArchitecture}
                className="underline decoration-[#CBD5E1] underline-offset-2 transition-colors hover:text-[#0F172A] dark:decoration-[#334155] dark:hover:text-[#F1F5F9]"
              >
                Архитектура AI Core
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`mx-auto max-w-3xl ${compactMode ? 'space-y-4 py-5' : 'space-y-6 py-8'}`}
          >
            {messages.map((message) => (
              <div key={message.id} className="space-y-2.5">
                {/* User message */}
                <div className="flex justify-end">
                  <div className="group max-w-[85%] sm:max-w-[75%] rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-[#0F172A] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#F1F5F9]">
                    <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                      {message.content}
                    </p>
                    <div className="mt-2 flex items-center justify-end gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                      <span>{formatTime(message.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Сохранено в сессии</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(message.id, message.content)}
                        aria-label="Скопировать сообщение"
                        className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#182235] dark:hover:text-[#F1F5F9]"
                      >
                        {copiedId === message.id ? (
                          <Check className="h-3.5 w-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Honest Stage 1 notice — no fabricated AI response */}
                <div className="flex items-start gap-3 px-1">
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] dark:border-[#1F2937] dark:bg-[#111827] dark:text-[#94A3B8]">
                    <Info className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1 text-[13px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                    <p>
                      Сообщение записано через REST API. Интеллектуальное ядро XQELON AI пока не
                      подключено к внешним моделям, поэтому ответ не имитируется.
                    </p>
                  </div>
                </div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3.5 sm:px-6 dark:border-[#1F2937] dark:bg-[#0B0F17]">
        <div className="mx-auto max-w-3xl">
          {sendError && (
            <div
              role="alert"
              className="mb-2.5 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-[13px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <span>{sendError}</span>
              <button
                type="button"
                onClick={onDismissError}
                className="shrink-0 text-[12px] font-medium underline underline-offset-2 hover:opacity-80"
              >
                Скрыть
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmit();
            }}
            className="flex items-end gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-2 pl-4 transition-colors focus-within:border-[#2563EB] dark:border-[#334155] dark:bg-[#111827] dark:focus-within:border-[#3B82F6]"
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              maxLength={LIMITS.messageContentMax}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Напишите сообщение для XQELON AI..."
              aria-label="Поле ввода сообщения"
              className="max-h-[180px] min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-relaxed text-[#0F172A] placeholder-[#94A3B8] focus:outline-none dark:text-[#F1F5F9] dark:placeholder-[#64748B]"
            />
            <button
              type="submit"
              disabled={!draft.trim() || isSending}
              aria-label="Отправить сообщение"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F172A] text-white transition-colors duration-150 hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] dark:disabled:bg-[#1F2937] dark:disabled:text-[#64748B]"
            >
              <ArrowUp className="h-4.5 w-4.5" />
            </button>
          </form>

          <div className="mt-2 flex items-center justify-between px-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
            <span>Enter — отправить · Shift+Enter — новая строка</span>
            <span className="tabular-nums">
              {draft.length > 0 ? `${draft.length} / ${LIMITS.messageContentMax}` : 'AI Core: этап 2'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
