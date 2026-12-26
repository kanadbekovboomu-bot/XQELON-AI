import { useEffect } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LoaderCircle,
  X,
} from 'lucide-react';
import {
  ROADMAP_STAGES,
  getRoadmapSummary,
  type RoadmapStageStatus,
} from '../../shared/roadmap.ts';

interface RoadmapModalProps {
  isOpen: boolean;
  selectedStageNumber: number;
  onSelectStage: (stageNumber: number) => void;
  onClose: () => void;
}

function renderStatusLabel(status: RoadmapStageStatus) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#15803D] dark:text-[#4ADE80] whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Завершён
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] whitespace-nowrap">
        <LoaderCircle className="h-3.5 w-3.5 shrink-0" />
        В процессе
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

export function RoadmapModal({
  isOpen,
  selectedStageNumber,
  onSelectStage,
  onClose,
}: RoadmapModalProps) {
  const summary = getRoadmapSummary(ROADMAP_STAGES);
  const selectedStage =
    ROADMAP_STAGES.find((s) => s.number === selectedStageNumber) ?? ROADMAP_STAGES[0];

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const canPrev = selectedStage.number > 1;
  const canNext = selectedStage.number < summary.total;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roadmap-modal-title"
    >
      <button
        type="button"
        aria-label="Закрыть дорожную карту"
        onClick={onClose}
        className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-[1px]"
      />

      <div className="relative z-10 flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-[#1F2937] dark:bg-[#111827]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] px-6 py-4 dark:border-[#1F2937]">
          <div className="min-w-0">
            <h2
              id="roadmap-modal-title"
              className="font-display text-[18px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]"
            >
              Дорожная карта XQELON AI
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#64748B] dark:text-[#94A3B8] tabular-nums">
              <span>Всего этапов: {summary.total}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#15803D] dark:text-[#4ADE80]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Завершено: {summary.completed}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA]">
                <LoaderCircle className="h-3.5 w-3.5" />
                В процессе: {summary.inProgress}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                Запланировано: {summary.planned}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно этапов"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#182235] dark:hover:text-[#F1F5F9]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Visual 12-segment progress overview */}
        <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3 dark:border-[#1F2937] dark:bg-[#0B0F17]">
          <div className="grid grid-cols-12 gap-1.5">
            {ROADMAP_STAGES.map((stage) => {
              const isSelected = stage.number === selectedStage.number;
              const barColor =
                stage.status === 'completed'
                  ? 'bg-[#16A34A] dark:bg-[#22C55E]'
                  : stage.status === 'in_progress'
                    ? 'bg-[#2563EB] dark:bg-[#3B82F6]'
                    : 'bg-[#CBD5E1] dark:bg-[#334155]';

              return (
                <button
                  key={stage.number}
                  type="button"
                  onClick={() => onSelectStage(stage.number)}
                  title={`Этап ${stage.number}: ${stage.title}`}
                  aria-label={`Выбрать этап ${stage.number}: ${stage.title}`}
                  className={`flex flex-col items-center gap-1 rounded-md py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                    isSelected ? 'bg-[#E2E8F0]/70 dark:bg-[#182235]' : 'hover:bg-[#E2E8F0]/40 dark:hover:bg-[#182235]/60'
                  }`}
                >
                  <span className={`h-1.5 w-[calc(100%-8px)] rounded-full ${barColor}`} />
                  <span className="font-mono text-[10px] font-medium text-[#475569] dark:text-[#94A3B8] tabular-nums">
                    {String(stage.number).padStart(2, '0')}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Two-column body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[290px_1fr] overflow-hidden">
          {/* Stages list */}
          <nav
            aria-label="Список этапов разработки"
            className="max-h-48 overflow-y-auto border-b border-[#E2E8F0] p-2.5 md:max-h-none md:border-r md:border-b-0 dark:border-[#1F2937]"
          >
            <ul className="space-y-0.5">
              {ROADMAP_STAGES.map((stage) => {
                const active = stage.number === selectedStage.number;
                return (
                  <li key={stage.number}>
                    <button
                      type="button"
                      onClick={() => onSelectStage(stage.number)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13px] transition-colors duration-150 ${
                        active
                          ? 'bg-[#EFF6FF] text-[#0F172A] dark:bg-[#182235] dark:text-[#F1F5F9]'
                          : 'text-[#334155] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#182235]/60'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`font-mono text-[11px] font-medium tabular-nums ${
                            stage.status === 'in_progress'
                              ? 'text-[#2563EB] dark:text-[#60A5FA]'
                              : stage.status === 'completed'
                                ? 'text-[#16A34A] dark:text-[#4ADE80]'
                                : 'text-[#64748B] dark:text-[#94A3B8]'
                          }`}
                        >
                          {String(stage.number).padStart(2, '0')}
                        </span>
                        <span className="truncate font-medium">{stage.title}</span>
                      </span>
                      <span className="shrink-0 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        {stage.status === 'completed'
                          ? 'Готово'
                          : stage.status === 'in_progress'
                            ? 'Активен'
                            : 'План'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Selected stage detail */}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 space-y-6">
            <div className="space-y-2 border-b border-[#E2E8F0] pb-4 dark:border-[#1F2937]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[12px] text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                  Этап {selectedStage.number} из {summary.total}
                </span>
                {renderStatusLabel(selectedStage.status)}
              </div>
              <h3 className="font-display text-xl font-semibold tracking-[-0.015em] text-[#0F172A] dark:text-[#F1F5F9]">
                {selectedStage.number}. {selectedStage.title}
              </h3>
              <p className="text-[14px] leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
                {selectedStage.summary}
              </p>
            </div>

            <div className="space-y-2.5">
              <h4 className="font-display text-[13px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Ключевые результаты этапа
              </h4>
              <ul className="space-y-2 text-[13px] leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                {selectedStage.deliverables.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${
                        selectedStage.status === 'completed'
                          ? 'bg-[#16A34A] dark:bg-[#22C55E]'
                          : selectedStage.status === 'in_progress'
                            ? 'bg-[#2563EB] dark:bg-[#3B82F6]'
                            : 'bg-[#94A3B8] dark:bg-[#475569]'
                      }`}
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 border-t border-[#E2E8F0] pt-4 dark:border-[#1F2937]">
              <h4 className="font-display text-[13px] font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Затрагиваемые модули
              </h4>
              <p className="font-mono text-[12px] text-[#64748B] dark:text-[#94A3B8]">
                {selectedStage.modules.join(' · ')}
              </p>
            </div>
          </div>
        </div>

        {/* Footer navigation */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] px-6 py-3 dark:border-[#1F2937]">
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => onSelectStage(selectedStage.number - 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-45 dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:hover:bg-[#182235] whitespace-nowrap"
          >
            <ChevronLeft className="h-4 w-4" />
            Предыдущий
          </button>

          <span className="hidden text-[12px] text-[#64748B] sm:inline dark:text-[#94A3B8] tabular-nums">
            {selectedStage.number} / {summary.total}
          </span>

          <button
            type="button"
            disabled={!canNext}
            onClick={() => onSelectStage(selectedStage.number + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-45 dark:border-[#334155] dark:bg-[#0B0F17] dark:text-[#F1F5F9] dark:hover:bg-[#182235] whitespace-nowrap"
          >
            Следующий
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
