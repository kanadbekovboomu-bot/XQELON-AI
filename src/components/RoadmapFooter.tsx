import { ChevronRight } from 'lucide-react';
import {
  CURRENT_STAGE_NUMBER,
  ROADMAP_STAGES,
  getRoadmapSummary,
  type RoadmapStageStatus,
} from '../../shared/roadmap.ts';

interface RoadmapFooterProps {
  onOpenStage: (stageNumber: number) => void;
}

const STATUS_SHORT_LABEL: Record<RoadmapStageStatus, string> = {
  completed: 'Завершён',
  in_progress: 'В процессе',
  planned: 'Запланирован',
};

export function RoadmapFooter({ onOpenStage }: RoadmapFooterProps) {
  const summary = getRoadmapSummary(ROADMAP_STAGES);
  const currentStage =
    ROADMAP_STAGES.find((stage) => stage.number === CURRENT_STAGE_NUMBER) ?? ROADMAP_STAGES[0];

  return (
    <footer
      aria-label="Индикатор этапов разработки XQELON AI"
      className="shrink-0 border-t border-[#E2E8F0] bg-white/90 px-4 py-2 backdrop-blur-sm sm:px-6 dark:border-[#1F2937] dark:bg-[#0E1420]/90"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* Current stage trigger */}
        <button
          type="button"
          onClick={() => onOpenStage(currentStage.number)}
          className="inline-flex min-w-0 items-center gap-2 rounded-md text-left text-[12px] font-medium text-[#0F172A] transition-colors hover:text-[#2563EB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] dark:text-[#F1F5F9] dark:hover:text-[#60A5FA] whitespace-nowrap"
        >
          <span className="font-mono text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
            {currentStage.number}/{summary.total}
          </span>
          <span className="truncate">
            Этап {currentStage.number}: {currentStage.title}
          </span>
          <span className="hidden text-[#64748B] sm:inline dark:text-[#94A3B8]">
            · {STATUS_SHORT_LABEL[currentStage.status]}
          </span>
        </button>

        {/* Interactive 12-stage progress track */}
        <div
          role="group"
          aria-label="Этапы разработки с 1 по 12"
          className="flex items-center gap-1 order-3 w-full sm:order-2 sm:w-auto"
        >
          {ROADMAP_STAGES.map((stage) => {
            const segmentClass =
              stage.status === 'completed'
                ? 'bg-[#16A34A] hover:bg-[#15803D] dark:bg-[#22C55E] dark:hover:bg-[#4ADE80]'
                : stage.status === 'in_progress'
                  ? 'bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#3B82F6] dark:hover:bg-[#60A5FA]'
                  : 'bg-[#CBD5E1] hover:bg-[#94A3B8] dark:bg-[#334155] dark:hover:bg-[#475569]';

            const label = `Этап ${stage.number}: ${stage.title} — ${STATUS_SHORT_LABEL[stage.status]}`;

            return (
              <button
                key={stage.number}
                type="button"
                onClick={() => onOpenStage(stage.number)}
                title={label}
                aria-label={label}
                className="group flex flex-1 sm:flex-none items-center py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-sm"
              >
                <span
                  className={`block h-2 w-full sm:w-5 md:w-6 rounded-full transition-colors duration-150 ${segmentClass}`}
                />
              </button>
            );
          })}
        </div>

        {/* Counters + open roadmap overview */}
        <div className="order-2 flex shrink-0 items-center gap-3 text-[11px] text-[#64748B] sm:order-3 dark:text-[#94A3B8] tabular-nums">
          <span className="hidden xl:inline whitespace-nowrap">
            Завершено: {summary.completed} · В процессе: {summary.inProgress} · Запланировано:{' '}
            {summary.planned}
          </span>
          <button
            type="button"
            onClick={() => onOpenStage(currentStage.number)}
            className="inline-flex items-center gap-0.5 font-medium text-[#334155] transition-colors hover:text-[#2563EB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-sm dark:text-[#CBD5E1] dark:hover:text-[#60A5FA] whitespace-nowrap"
          >
            Все этапы
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>
      </div>
    </footer>
  );
}
