import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarOff,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  Layers,
  Minus,
  MoonStar,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Zap
} from 'lucide-react';
import type { EnergyLevel, ScheduledBlock, TimeWindow } from '../types/domain';
import { usePlanner } from '../store/PlannerContext';
import { getEffectiveWindowsForDate } from '../engine/scheduler';
import {
  addDays,
  DAY_LABELS_FA,
  DAY_SHORT_FA,
  formatDisplayDate,
  formatDurationCompact,
  formatDurationFa,
  formatTimeRange,
  getDayOfWeek,
  parseDateUTC,
  toPersianDigits
} from '../utils/date';
import { BottomSheet, EnergyBadge, timeInputToMinute } from './ui';
import { CarryoverBanner } from './CarryoverBanner';
import { DisruptionModal } from './DisruptionModal';
import { BlockEditorSheet } from './BlockEditorSheet';

const MANUAL_DURATION_PRESETS = [30, 45, 60, 90, 120];

const BLOCK_STATUS_META: Record<
  Exclude<ScheduledBlock['status'], 'planned'>,
  { label: string; className: string }
> = {
  done: {
    label: 'انجام شد',
    className:
      'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  },
  partial: {
    label: 'ناقص',
    className:
      'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
  },
  skipped: {
    label: 'انجام نشد',
    className:
      'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
  }
};

function getDisplayDayNumber(
  dateStr: string,
  calendar: 'persian' | 'gregorian'
): string {
  const dt = parseDateUTC(dateStr);
  const locale = calendar === 'persian' ? 'fa-IR-u-ca-persian' : 'fa-IR';
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      day: 'numeric'
    }).format(dt);
  } catch {
    return toPersianDigits(Number(dateStr.split('-')[2] || 1));
  }
}

export const TodayView: React.FC<{ onGoToCheckIn: (date: string) => void }> = ({
  onGoToCheckIn
}) => {
  const { state, today, replan, setDayOverride, addManualBlock } = usePlanner();

  const [selectedDate, setSelectedDate] = useState(today);
  const [editingBlock, setEditingBlock] = useState<ScheduledBlock | null>(null);
  const [disruptionOpen, setDisruptionOpen] = useState(false);
  const [addManualOpen, setAddManualOpen] = useState(false);
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  // Add manual block form state
  const [manualSourceType, setManualSourceType] = useState<'track' | 'deadline'>('track');
  const [manualRefId, setManualRefId] = useState('');
  const [manualStartHHMM, setManualStartHHMM] = useState('19:00');
  const [manualPostMidnight, setManualPostMidnight] = useState(false);
  const [manualDuration, setManualDuration] = useState(60);
  const [manualEnergy, setManualEnergy] = useState<EnergyLevel>('medium');

  const categoryById = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const c of state.categories) {
      map.set(c.id, { name: c.name, color: c.color });
    }
    return map;
  }, [state.categories]);

  const activeTracks = useMemo(
    () => state.trackItems.filter((t) => t.active),
    [state.trackItems]
  );

  const activeDeadlines = useMemo(
    () => state.deadlineTasks.filter((d) => d.status === 'active'),
    [state.deadlineTasks]
  );

  const stripDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = -1; i <= 12; i++) {
      arr.push(addDays(today, i));
    }
    return arr;
  }, [today]);

  const blocksCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of state.scheduledBlocks) {
      map.set(b.date, (map.get(b.date) ?? 0) + 1);
    }
    return map;
  }, [state.scheduledBlocks]);

  const dayOverride = state.dayOverrides[selectedDate];
  const effectiveWindows = useMemo(
    () => getEffectiveWindowsForDate(state, selectedDate),
    [state, selectedDate]
  );

  const dayBlocks = useMemo(
    () =>
      state.scheduledBlocks
        .filter((b) => b.date === selectedDate)
        .sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id)),
    [state.scheduledBlocks, selectedDate]
  );

  const { freeMinutes, plannedMinutes, checkedInCount } = useMemo(() => {
    const free = effectiveWindows.reduce(
      (sum, w) => sum + Math.max(0, w.endMinute - w.startMinute),
      0
    );
    const planned = dayBlocks.reduce(
      (sum, b) => sum + Math.max(0, b.endMinute - b.startMinute),
      0
    );
    const checked = dayBlocks.filter((b) => b.status !== 'planned').length;
    return { freeMinutes: free, plannedMinutes: planned, checkedInCount: checked };
  }, [effectiveWindows, dayBlocks]);

  // Group blocks under their matching availability window
  const { windowGroups, outsideBlocks } = useMemo(() => {
    const map = new Map<string, ScheduledBlock[]>();
    for (const w of effectiveWindows) {
      map.set(w.id, []);
    }
    const outside: ScheduledBlock[] = [];

    for (const block of dayBlocks) {
      const fullMatch = effectiveWindows.find(
        (w) => block.startMinute >= w.startMinute && block.endMinute <= w.endMinute
      );
      const startMatch =
        fullMatch ??
        effectiveWindows.find(
          (w) => block.startMinute >= w.startMinute && block.startMinute < w.endMinute
        );
      if (startMatch) {
        map.get(startMatch.id)?.push(block);
      } else {
        outside.push(block);
      }
    }

    const groups: Array<{ window: TimeWindow; blocks: ScheduledBlock[] }> =
      effectiveWindows.map((w) => ({
        window: w,
        blocks: map.get(w.id) ?? []
      }));

    return { windowGroups: groups, outsideBlocks: outside };
  }, [effectiveWindows, dayBlocks]);

  const openManualSheet = () => {
    const hasTracks = activeTracks.length > 0;
    const hasDeadlines = activeDeadlines.length > 0;
    if (hasTracks) {
      setManualSourceType('track');
      setManualRefId(activeTracks[0].id);
      setManualEnergy(activeTracks[0].energyRequired);
    } else if (hasDeadlines) {
      setManualSourceType('deadline');
      setManualRefId(activeDeadlines[0].id);
      setManualEnergy(activeDeadlines[0].energyRequired);
    } else {
      setManualRefId('');
    }
    setManualStartHHMM('19:00');
    setManualPostMidnight(false);
    setManualDuration(60);
    setAddManualOpen(true);
  };

  const handleManualSourceChange = (type: 'track' | 'deadline') => {
    setManualSourceType(type);
    if (type === 'track') {
      const first = activeTracks[0];
      setManualRefId(first?.id ?? '');
      if (first) setManualEnergy(first.energyRequired);
    } else {
      const first = activeDeadlines[0];
      setManualRefId(first?.id ?? '');
      if (first) setManualEnergy(first.energyRequired);
    }
  };

  const handleManualRefChange = (id: string) => {
    setManualRefId(id);
    if (manualSourceType === 'track') {
      const found = activeTracks.find((t) => t.id === id);
      if (found) setManualEnergy(found.energyRequired);
    } else {
      const found = activeDeadlines.find((d) => d.id === id);
      if (found) setManualEnergy(found.energyRequired);
    }
  };

  const handleSubmitManualBlock = () => {
    const startMinute = timeInputToMinute(manualStartHHMM, manualPostMidnight);
    const endMinute = startMinute + manualDuration;

    if (manualSourceType === 'track') {
      const track = activeTracks.find((t) => t.id === manualRefId);
      if (!track) return;
      addManualBlock(
        {
          date: selectedDate,
          startMinute,
          endMinute,
          sourceType: 'track',
          categoryId: track.categoryId,
          trackItemId: track.id,
          title: track.name,
          energy: manualEnergy
        },
        true
      );
    } else {
      const task = activeDeadlines.find((d) => d.id === manualRefId);
      if (!task) return;
      addManualBlock(
        {
          date: selectedDate,
          startMinute,
          endMinute,
          sourceType: 'deadline',
          categoryId: task.categoryId,
          trackItemId: task.trackItemId,
          deadlineTaskId: task.id,
          title: task.title,
          energy: manualEnergy
        },
        true
      );
    }
    setAddManualOpen(false);
  };

  const relativeTag =
    selectedDate === today
      ? 'امروز'
      : selectedDate === addDays(today, 1)
        ? 'فردا'
        : selectedDate === addDays(today, -1)
          ? 'دیروز'
          : null;

  const utilizationPct =
    freeMinutes > 0
      ? Math.min(100, Math.round((plannedMinutes / freeMinutes) * 100))
      : 0;

  const renderBlockCard = (block: ScheduledBlock) => {
    const category = block.categoryId
      ? categoryById.get(block.categoryId)
      : undefined;
    const accentColor = category?.color ?? '#6366f1';
    const duration = Math.max(0, block.endMinute - block.startMinute);
    const statusMeta =
      block.status !== 'planned' ? BLOCK_STATUS_META[block.status] : null;

    return (
      <button
        key={block.id}
        type="button"
        onClick={() => setEditingBlock(block)}
        className="group relative w-full text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-indigo-400/60 dark:hover:border-indigo-500/60 p-3.5 pr-4.5 shadow-xs transition-all active:scale-[0.99]"
      >
        {/* Category color accent bar (RTL start/right side) */}
        <span
          aria-hidden="true"
          className="absolute right-1.5 top-3 bottom-3 w-1 rounded-full"
          style={{ backgroundColor: accentColor }}
        />

        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                  {formatTimeRange(block.startMinute, block.endMinute)}
                </span>
                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-semibold text-slate-600 dark:text-slate-300">
                  {formatDurationCompact(duration)}
                </span>
                {block.isPinned && (
                  <span
                    title="قفل‌شده (پین)"
                    className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300 font-semibold"
                  >
                    <Pin className="h-3 w-3" />
                    قفل
                  </span>
                )}
              </div>

              <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                {block.title}
              </h4>
            </div>

            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <EnergyBadge energy={block.energy} compact />
              {statusMeta && (
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusMeta.className}`}
                >
                  {statusMeta.label}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: accentColor }}
              />
              <span>{category?.name ?? 'بدون دسته‌بندی'}</span>
              {block.sourceType === 'deadline' && (
                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                  ددلاین
                </span>
              )}
            </div>
          </div>

          {block.reason && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2 border-t border-slate-100 dark:border-slate-800/80 pt-1.5">
              {block.reason}
            </p>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Top Summary Header */}
      <header className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm p-4 space-y-3.5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 truncate">
                {formatDisplayDate(selectedDate, state.settings.calendarDisplay, {
                  includeWeekday: true
                })}
              </h2>
              {relativeTag && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    relativeTag === 'امروز'
                      ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {relativeTag}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {DAY_LABELS_FA[getDayOfWeek(selectedDate)]} • برای ویرایش یا قفل کردن، روی هر بلاک بزنید
            </p>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <button
            type="button"
            onClick={() => setDisruptionOpen(true)}
            className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-gradient-to-l from-rose-500/15 to-amber-500/15 hover:from-rose-500/25 hover:to-amber-500/25 px-3 text-xs font-bold text-rose-800 dark:text-rose-200 transition-colors"
          >
            <Zap className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
            <span>امروز به‌هم ریخت!</span>
          </button>

          <button
            type="button"
            onClick={() => replan(selectedDate)}
            className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 px-4 text-xs font-bold text-white shadow-sm transition-colors"
          >
            <RefreshCw className="h-4 w-4 shrink-0" />
            <span>ری‌پلن</span>
          </button>
        </div>

        {/* Metrics Row */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                ظرفیت آزاد
              </span>
              {dayOverride && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                    dayOverride.mode === 'unavailable'
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {dayOverride.mode === 'unavailable' ? 'تعطیل' : 'ویژه'}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm font-extrabold text-slate-900 dark:text-slate-100">
              {formatDurationCompact(freeMinutes)}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5">
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              برنامه‌ریزی‌شده
            </span>
            <p className="mt-1 text-sm font-extrabold text-indigo-700 dark:text-indigo-300">
              {formatDurationCompact(plannedMinutes)}
            </p>
            <div className="mt-1.5 h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all"
                style={{ width: `${utilizationPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5">
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              تعداد بلاک‌ها
            </span>
            <p className="mt-1 text-sm font-extrabold text-slate-900 dark:text-slate-100">
              {toPersianDigits(dayBlocks.length)}{' '}
              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                بلاک
              </span>
            </p>
          </div>
        </div>
      </header>

      {/* 14-Day Horizontal Date Strip */}
      <nav
        aria-label="انتخاب تاریخ"
        className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-1"
      >
        {stripDates.map((d) => {
          const dow = getDayOfWeek(d);
          const isSelected = d === selectedDate;
          const isToday = d === today;
          const count = blocksCountByDate.get(d) ?? 0;
          const hasOverride = Boolean(state.dayOverrides[d]);
          const isUnavailable = state.dayOverrides[d]?.mode === 'unavailable';

          return (
            <button
              key={d}
              type="button"
              onClick={() => setSelectedDate(d)}
              aria-label={`${DAY_LABELS_FA[dow]} ${formatDisplayDate(
                d,
                state.settings.calendarDisplay
              )}`}
              className={`min-w-[52px] min-h-[68px] shrink-0 flex flex-col items-center justify-between rounded-2xl border px-2 py-2 transition-all ${
                isSelected
                  ? 'border-indigo-500 bg-indigo-600 text-white shadow-md shadow-indigo-500/20'
                  : isToday
                    ? 'border-indigo-500/45 bg-indigo-500/10 text-indigo-800 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <span
                className={`text-[10px] font-medium ${
                  isSelected
                    ? 'text-indigo-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {DAY_SHORT_FA[dow]}
              </span>
              <span className="text-base font-extrabold leading-none">
                {getDisplayDayNumber(d, state.settings.calendarDisplay)}
              </span>
              <div className="flex items-center justify-center gap-1 h-2.5">
                {hasOverride ? (
                  isUnavailable ? (
                    <Ban
                      className={`h-2.5 w-2.5 ${
                        isSelected ? 'text-rose-200' : 'text-rose-500'
                      }`}
                    />
                  ) : (
                    <SlidersHorizontal
                      className={`h-2.5 w-2.5 ${
                        isSelected ? 'text-amber-200' : 'text-amber-500'
                      }`}
                    />
                  )
                ) : null}
                {count > 0 && (
                  <span className="flex items-center gap-0.5">
                    {Array.from({ length: Math.min(3, count) }).map((_, i) => (
                      <span
                        key={i}
                        className={`h-1.5 w-1.5 rounded-full ${
                          isSelected
                            ? 'bg-white/90'
                            : 'bg-indigo-500 dark:bg-indigo-400'
                        }`}
                      />
                    ))}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </nav>

      {/* Carryover Banner */}
      <CarryoverBanner />

      {/* Collapsible Scheduler Warnings Banner */}
      {state.lastWarnings.length > 0 && (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/8 dark:bg-amber-500/10 overflow-hidden">
          <button
            type="button"
            onClick={() => setWarningsExpanded((v) => !v)}
            className="min-h-11 w-full flex items-center justify-between gap-2 px-4 py-2.5 text-right"
          >
            <span className="inline-flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {toPersianDigits(state.lastWarnings.length)} هشدار در آخرین برنامه‌ریزی
            </span>
            {warningsExpanded ? (
              <ChevronUp className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            ) : (
              <ChevronDown className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            )}
          </button>
          {warningsExpanded && (
            <ul className="border-t border-amber-500/20 px-4 py-3 space-y-2">
              {state.lastWarnings.map((w) => (
                <li
                  key={w.id}
                  className="flex items-start gap-2 text-xs text-slate-800 dark:text-slate-200"
                >
                  <span
                    className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                      w.severity === 'error'
                        ? 'bg-rose-500'
                        : w.severity === 'warning'
                          ? 'bg-amber-500'
                          : 'bg-sky-500'
                    }`}
                  />
                  <span className="leading-relaxed">{w.message}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Timeline View */}
      <section className="space-y-4">
        {dayOverride?.mode === 'unavailable' && (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 dark:bg-rose-500/10 p-6 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-600 dark:text-rose-300">
              <CalendarOff className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                این روز بدون ظرفیت خالی علامت‌گذاری شده
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {dayOverride.note ||
                  'زمان‌بندی خودکار بلاک‌ها را به روزهای آینده منتقل کرده است.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDayOverride(selectedDate, null)}
              className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-500/35 px-4 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
              بازگردانی به ظرفیت عادی این روز
            </button>
          </div>
        )}

        {dayOverride?.mode !== 'unavailable' && effectiveWindows.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/50 p-6 text-center space-y-2.5">
            <MoonStar className="mx-auto h-7 w-7 text-slate-400" />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              برای این روز بازه زمانی آزاد تعریف نشده است
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              می‌توانید از دکمه «امروز به‌هم ریخت!» ظرفیت موقت اضافه کنید یا یک بلاک دستی بسازید.
            </p>
          </div>
        )}

        {windowGroups.map(({ window: w, blocks }) => (
          <div key={w.id} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-500 shrink-0" />
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                  {w.label || 'بازه زمانی'}
                </h3>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                  {formatTimeRange(w.startMinute, w.endMinute)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  {formatDurationCompact(w.endMinute - w.startMinute)}
                </span>
                <EnergyBadge energy={w.energy} compact />
              </div>
            </div>

            {blocks.length > 0 ? (
              <div className="space-y-2.5 pr-2 border-r-2 border-slate-200 dark:border-slate-800">
                {blocks.map(renderBlockCard)}
              </div>
            ) : (
              <div className="mr-2 rounded-xl border border-dashed border-slate-300/80 dark:border-slate-800 px-3.5 py-3 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                زمان آزاد در این بازه (بدون بلاک برنامه‌ریزی‌شده)
              </div>
            )}
          </div>
        ))}

        {outsideBlocks.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                <h3 className="text-xs font-bold text-amber-700 dark:text-amber-300">
                  خارج از بازه‌های معمول / دستی
                </h3>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {toPersianDigits(outsideBlocks.length)} بلاک
              </span>
            </div>
            <div className="space-y-2.5 pr-2 border-r-2 border-amber-500/40">
              {outsideBlocks.map(renderBlockCard)}
            </div>
          </div>
        )}

        {/* Inline add manual block button */}
        <button
          type="button"
          onClick={openManualSheet}
          className="min-h-12 w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-dashed border-indigo-500/50 bg-indigo-500/6 hover:bg-indigo-500/12 text-xs font-bold text-indigo-700 dark:text-indigo-300 transition-colors"
        >
          <Plus className="h-4 w-4" />
          افزودن بلاک دستی
        </button>

        {/* Prominent Nightly Check-in Card */}
        <button
          type="button"
          onClick={() => onGoToCheckIn(selectedDate)}
          className="w-full rounded-2xl border border-emerald-500/35 bg-gradient-to-l from-emerald-500/15 via-teal-500/10 to-indigo-500/10 hover:from-emerald-500/20 hover:to-indigo-500/15 p-4 flex items-center justify-between gap-3 text-right transition-all shadow-sm active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                ثبت گزارش شبانه این روز
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                {dayBlocks.length > 0
                  ? `${toPersianDigits(checkedInCount)} از ${toPersianDigits(
                      dayBlocks.length
                    )} بلاک ثبت شده • زمان واقعی و کارهای خارج از برنامه`
                  : 'ثبت فعالیت‌های خارج از برنامه و ری‌پلن روزهای آینده'}
              </p>
            </div>
          </div>
          <ChevronLeft className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
        </button>
      </section>

      {/* Modals / Sheets */}
      <DisruptionModal
        open={disruptionOpen}
        date={selectedDate}
        onClose={() => setDisruptionOpen(false)}
      />

      <BlockEditorSheet
        block={editingBlock}
        onClose={() => setEditingBlock(null)}
      />

      <BottomSheet
        open={addManualOpen}
        onClose={() => setAddManualOpen(false)}
        title="افزودن بلاک دستی"
        subtitle={formatDisplayDate(selectedDate, state.settings.calendarDisplay, {
          includeWeekday: true
        })}
      >
        <div className="space-y-4">
          {/* Source Type Switch */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => handleManualSourceChange('track')}
              className={`min-h-10 rounded-lg text-xs font-bold transition-colors ${
                manualSourceType === 'track'
                  ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              مسیر مستمر ({toPersianDigits(activeTracks.length)})
            </button>
            <button
              type="button"
              onClick={() => handleManualSourceChange('deadline')}
              className={`min-h-10 rounded-lg text-xs font-bold transition-colors ${
                manualSourceType === 'deadline'
                  ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              کار ددلاین‌دار ({toPersianDigits(activeDeadlines.length)})
            </button>
          </div>

          {/* Item Selector */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              انتخاب آیتم
            </label>
            {manualSourceType === 'track' ? (
              activeTracks.length > 0 ? (
                <select
                  value={manualRefId}
                  onChange={(e) => handleManualRefChange(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  {activeTracks.map((t) => {
                    const cat = categoryById.get(t.categoryId);
                    return (
                      <option key={t.id} value={t.id}>
                        {t.name} {cat ? `(${cat.name})` : ''}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 text-xs text-slate-500 dark:text-slate-400">
                  مسیر فعالی وجود ندارد.
                </p>
              )
            ) : activeDeadlines.length > 0 ? (
              <select
                value={manualRefId}
                onChange={(e) => handleManualRefChange(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                {activeDeadlines.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} (ددلاین:{' '}
                    {formatDisplayDate(d.dueDate, state.settings.calendarDisplay, {
                      compact: true
                    })}
                    )
                  </option>
                ))}
              </select>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 text-xs text-slate-500 dark:text-slate-400">
                کار ددلاین‌دار فعالی وجود ندارد.
              </p>
            )}
          </div>

          {/* Start time */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                ساعت شروع
              </label>
              <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                {formatTimeRange(
                  timeInputToMinute(manualStartHHMM, manualPostMidnight),
                  timeInputToMinute(manualStartHHMM, manualPostMidnight) +
                    manualDuration
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="time"
                dir="ltr"
                value={manualStartHHMM}
                onChange={(e) => setManualStartHHMM(e.target.value)}
                className="min-h-11 flex-1 min-w-[130px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <label className="min-h-11 inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={manualPostMidnight}
                  onChange={(e) => setManualPostMidnight(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-400 accent-indigo-600"
                />
                بعد از نیمه‌شب (بامداد)
              </label>
            </div>
          </div>

          {/* Duration */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                مدت زمان
              </label>
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                {formatDurationFa(manualDuration)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setManualDuration((d) => Math.max(15, d - 15))}
                aria-label="کاهش ۱۵ دقیقه"
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="number"
                min={15}
                max={480}
                step={15}
                value={manualDuration}
                onChange={(e) =>
                  setManualDuration(
                    Math.min(480, Math.max(15, Number(e.target.value) || 15))
                  )
                }
                className="min-h-11 flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-center text-sm font-bold text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setManualDuration((d) => Math.min(480, d + 15))}
                aria-label="افزایش ۱۵ دقیقه"
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MANUAL_DURATION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setManualDuration(preset)}
                  className={`min-h-9 flex-1 min-w-[54px] rounded-xl border px-2 text-[11px] font-semibold transition-colors ${
                    manualDuration === preset
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {formatDurationFa(preset)}
                </button>
              ))}
            </div>
          </div>

          {/* Energy */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              سطح انرژی موردنیاز
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'light', label: 'سبک' },
                  { value: 'medium', label: 'متوسط' },
                  { value: 'deep', label: 'عمیق' }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setManualEnergy(opt.value)}
                  className={`min-h-10 rounded-xl border text-xs font-semibold transition-colors ${
                    manualEnergy === opt.value
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={!manualRefId}
            onClick={handleSubmitManualBlock}
            className="min-h-12 w-full rounded-2xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:pointer-events-none text-sm font-bold text-white shadow-md transition-colors"
          >
            افزودن و قفل در برنامه
          </button>
        </div>
      </BottomSheet>
    </div>
  );
};
