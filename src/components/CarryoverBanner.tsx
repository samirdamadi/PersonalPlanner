import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftCircle,
  CalendarClock,
  Check,
  Clock,
  Trash2
} from 'lucide-react';
import type { CarryoverItem } from '../types/domain';
import { usePlanner } from '../store/PlannerContext';
import {
  addDays,
  formatDisplayDate,
  formatDurationFa,
  toPersianDigits
} from '../utils/date';

interface CarryoverDraft {
  minutes: number;
  newDueDate: string;
}

const TYPE_META: Record<
  CarryoverItem['targetType'],
  { label: string; badgeClass: string }
> = {
  deadline: {
    label: 'ددلاین گذشته',
    badgeClass:
      'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
  },
  track_period: {
    label: 'کسری هفته قبل',
    badgeClass:
      'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
  },
  missed_block: {
    label: 'بلاک ناتمام',
    badgeClass:
      'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
  }
};

export const CarryoverBanner: React.FC = () => {
  const { state, today, resolveCarryover } = usePlanner();
  const [drafts, setDrafts] = useState<Record<string, CarryoverDraft>>({});

  const pendingItems = useMemo(
    () => state.carryoverItems.filter((c) => c.status === 'pending'),
    [state.carryoverItems]
  );

  const categoryById = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const c of state.categories) {
      map.set(c.id, { name: c.name, color: c.color });
    }
    return map;
  }, [state.categories]);

  if (pendingItems.length === 0) return null;

  const getDraft = (item: CarryoverItem): CarryoverDraft => {
    const existing = drafts[item.id];
    if (existing) return existing;
    return {
      minutes: item.shortfallMinutes,
      newDueDate: item.newDueDate ?? addDays(today, 3)
    };
  };

  const updateDraft = (item: CarryoverItem, patch: Partial<CarryoverDraft>) => {
    setDrafts((prev) => {
      const current = prev[item.id] ?? {
        minutes: item.shortfallMinutes,
        newDueDate: item.newDueDate ?? addDays(today, 3)
      };
      return {
        ...prev,
        [item.id]: { ...current, ...patch }
      };
    });
  };

  const handleHalf = (item: CarryoverItem) => {
    const rawHalf = item.shortfallMinutes / 2;
    const rounded =
      item.shortfallMinutes >= 30
        ? Math.max(15, Math.round(rawHalf / 15) * 15)
        : Math.max(1, Math.round(rawHalf));
    updateDraft(item, { minutes: rounded });
  };

  const handleCarryOver = (item: CarryoverItem) => {
    const draft = getDraft(item);
    if (item.targetType === 'deadline') {
      resolveCarryover(item.id, {
        action: 'carry_over',
        carriedMinutes: item.shortfallMinutes,
        newDueDate: draft.newDueDate || addDays(today, 3)
      });
    } else {
      const safeMinutes = Math.max(0, Math.round(draft.minutes));
      resolveCarryover(item.id, {
        action: 'carry_over',
        carriedMinutes: safeMinutes
      });
    }
  };

  const handleDrop = (item: CarryoverItem) => {
    resolveCarryover(item.id, { action: 'drop' });
  };

  return (
    <section
      aria-label="کسری‌ها و موارد منتقل‌نشده"
      className="rounded-2xl border border-amber-500/35 bg-gradient-to-l from-amber-500/12 via-amber-500/5 to-indigo-500/10 dark:from-amber-500/15 dark:via-slate-900/90 dark:to-indigo-500/15 p-4 space-y-3 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              تصمیم درباره کسری‌ها و عقب‌افتاده‌ها
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              انتخاب کنید به روزهای آینده منتقل شوند یا رها شوند
            </p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-amber-500/20 border border-amber-500/30 px-2.5 py-1 text-xs font-bold text-amber-800 dark:text-amber-200">
          {toPersianDigits(pendingItems.length)} مورد
        </span>
      </div>

      <div className="space-y-2.5">
        {pendingItems.map((item) => {
          const meta = TYPE_META[item.targetType];
          const draft = getDraft(item);
          const category = item.categoryId
            ? categoryById.get(item.categoryId)
            : undefined;
          const isDeadline = item.targetType === 'deadline';

          return (
            <div
              key={item.id}
              className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/90 dark:bg-slate-950/75 p-3.5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    {category && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: category.color }}
                        />
                        {category.name}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                    {item.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      کسری: {formatDurationFa(item.shortfallMinutes)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                      مبدأ:{' '}
                      {formatDisplayDate(
                        item.originDate,
                        state.settings.calendarDisplay,
                        { compact: true }
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {isDeadline ? (
                <div className="space-y-2 rounded-xl bg-slate-100/80 dark:bg-slate-900/90 p-2.5">
                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    تاریخ ددلاین جدید:
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      dir="ltr"
                      value={draft.newDueDate}
                      min={today}
                      onChange={(e) =>
                        updateDraft(item, { newDueDate: e.target.value })
                      }
                      className="min-h-10 flex-1 min-w-[140px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                    <div className="flex items-center gap-1.5">
                      {[
                        { label: 'فردا', offset: 1 },
                        { label: '۳ روز', offset: 3 },
                        { label: '۱ هفته', offset: 7 }
                      ].map((opt) => {
                        const target = addDays(today, opt.offset);
                        const active = draft.newDueDate === target;
                        return (
                          <button
                            key={opt.offset}
                            type="button"
                            onClick={() =>
                              updateDraft(item, { newDueDate: target })
                            }
                            className={`min-h-9 rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100/80 dark:bg-slate-900/90 p-2.5">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      مقدار انتقال (دقیقه):
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={15}
                      value={draft.minutes}
                      onChange={(e) =>
                        updateDraft(item, {
                          minutes: Math.max(0, Number(e.target.value) || 0)
                        })
                      }
                      className="min-h-9 w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-center text-xs font-bold text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft(item, { minutes: item.shortfallMinutes })
                      }
                      className={`min-h-9 inline-flex items-center gap-1 rounded-lg border px-3 text-[11px] font-medium transition-colors ${
                        draft.minutes === item.shortfallMinutes
                          ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      {draft.minutes === item.shortfallMinutes && (
                        <Check className="h-3 w-3" />
                      )}
                      کلش
                    </button>
                    <button
                      type="button"
                      onClick={() => handleHalf(item)}
                      className="min-h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                    >
                      نصفش
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button
                  type="button"
                  onClick={() => handleCarryOver(item)}
                  className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 px-3 text-xs font-bold text-white shadow-sm transition-colors"
                >
                  <ArrowLeftCircle className="h-4 w-4 shrink-0" />
                  <span>منتقل به آینده (ری‌پلن)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDrop(item)}
                  className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-rose-500/50 hover:text-rose-600 dark:hover:text-rose-400 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>رها کن</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
