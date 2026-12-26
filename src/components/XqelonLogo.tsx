interface XqelonLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

export function XqelonLogo({ size = 28, showWordmark = true, className = '' }: XqelonLogoProps) {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="30"
          height="30"
          rx="8"
          className="fill-[#0F172A] dark:fill-[#F1F5F9]"
        />
        <path
          d="M9.5 9.5L16 16M22.5 9.5L16 16M16 16L9.5 22.5M16 16L22.5 22.5"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          className="text-[#F8FAFC] dark:text-[#0B0F17]"
        />
        <circle
          cx="16"
          cy="16"
          r="2.6"
          className="fill-[#3B82F6] dark:fill-[#2563EB]"
        />
        <circle
          cx="22.5"
          cy="9.5"
          r="1.5"
          className="fill-[#60A5FA] dark:fill-[#2563EB]"
        />
      </svg>
      {showWordmark && (
        <span className="font-display text-[15px] font-bold tracking-[0.04em] text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap shrink-0">
          XQELON AI
        </span>
      )}
    </div>
  );
}
