import React from 'react';
import { X, Zap, Flame, Feather } from 'lucide-react';
import type { EnergyLevel } from '../types/domain';
import { ENERGY_LABELS_FA } from '../utils/date';

export const EnergyBadge: React.FC<{ energy: EnergyLevel; compact?: boolean }> = ({
  energy,
  compact = false
}) => {
  const styles: Record<EnergyLevel, string> = {
    light:
      'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/25',
    medium:
      'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
    deep:
      'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25'
  };

  const Icon = energy === 'deep' ? Flame : energy === 'medium' ? Zap : Feather;
  const label = compact
    ? energy === 'deep'
      ? 'عمیق'
      : energy === 'medium'
        ? 'متوسط'
        : 'سبک'
    : ENERGY_LABELS_FA[energy];

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${styles[energy]}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </span>
  );
};

export const BottomSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, children }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 backdrop-blur-xs sm:items-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 pb-8 space-y-4">{children}</div>
      </div>
    </div>
  );
};

/** Helper to parse HH:MM + optional post-midnight (+24h) checkbox into minute integer */
export function timeInputToMinute(hhmm: string, postMidnight: boolean): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Math.min(23, Math.max(0, Number(hStr) || 0));
  const m = Math.min(59, Math.max(0, Number(mStr) || 0));
  return (postMidnight ? 1440 : 0) + h * 60 + m;
}

export function minuteToTimeInput(minute: number): { hhmm: string; postMidnight: boolean } {
  const postMidnight = minute >= 1440;
  const normalized = ((minute % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return {
    hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    postMidnight
  };
}
