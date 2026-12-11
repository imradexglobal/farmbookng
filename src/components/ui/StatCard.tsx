import React from 'react';

type StatTone = 'emerald' | 'amber' | 'rose' | 'sky' | 'violet' | 'slate';

const TONE_MAP: Record<StatTone, { icon: string; value: string }> = {
  emerald: {
    icon: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
    value: 'text-emerald-700 dark:text-emerald-400',
  },
  amber: {
    icon: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
    value: 'text-amber-700 dark:text-amber-400',
  },
  rose: {
    icon: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
    value: 'text-rose-700 dark:text-rose-400',
  },
  sky: {
    icon: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400',
    value: 'text-sky-700 dark:text-sky-400',
  },
  violet: {
    icon: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400',
    value: 'text-violet-700 dark:text-violet-400',
  },
  slate: {
    icon: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    value: 'text-slate-900 dark:text-slate-100',
  },
};

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: StatTone;
  emphasizeValue?: boolean;
  className?: string;
}

export function StatCard({
  label,
  value,
  subtext,
  icon: Icon,
  tone = 'slate',
  emphasizeValue = false,
  className = '',
}: StatCardProps) {
  const styles = TONE_MAP[tone];
  return (
    <div className={`erp-card p-4 ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
          {label}
        </p>
        {Icon && (
          <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${styles.icon}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
        )}
      </div>
      <p
        className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${
          emphasizeValue ? styles.value : 'text-slate-900 dark:text-slate-100'
        }`}
      >
        {value}
      </p>
      {subtext && (
        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtext}</div>
      )}
    </div>
  );
}
