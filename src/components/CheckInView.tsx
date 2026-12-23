import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Minus,
  Plus,
  PlusCircle,
  Sparkles,
  Trash2
} from 'lucide-react';
import type {
  CheckInBlockDecision,
  ScheduledBlock,
  TimeLogEntry,
  UnplannedLogInput
} from '../types/domain';
import { usePlanner, type CheckInResult } from '../store/PlannerContext';
import {
  addDays,
  formatDisplayDate,
  formatDurationFa,
  formatTimeRange,
  toPersianDigits
} from '../utils/date';
import { CarryoverBanner } from './CarryoverBanner';

type BlockOutcomeChoice = 'done' | 'partial' | 'skipped';
type CarryoverChoice = 'carry_over' | 'drop' | 'ask_later';

interface BlockRowDraft {
  outcome: BlockOutcomeChoice;
  actualMinutes: number;
  note: string;
  carryoverAction: CarryoverChoice;
}

type UnplannedMode = 'track' | 'deadline' | 'custom';

export const CheckInView: React.FC<{ initialDate?: string }> = ({
  initialDate
}) => {
  const { state, isLoading, today, submitCheckIn } = usePlanner();

  const [date, setDate] = useState(initialDate ?? today);
  const [drafts, setDrafts] = useState<Record<string, BlockRowDraft>>({});
  const [unplannedQueue, setUnplannedQueue] = useState<UnplannedLogInput[]>([]);
  const [showUnplannedForm, setShowUnplannedForm] = useState(false);

  // Unplanned input form state
  const [unplannedMode, setUnplannedMode] = useState<UnplannedMode>('track');
  const [unplannedRefId, setUnplannedRefId] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customCategoryId, setCustomCategoryId] = useState('');
  const [unplannedMinutes, setUnplannedMinutes] = useState(30);
  const [unplannedNote, setUnplannedNote] = useState('');

  const [submitResult, setSubmitResult] = useState<CheckInResult | null>(null);

  useEffect(() => {
    if (initialDate) {
      setDate(initialDate);
    }
  }, [initialDate]);

  const categoryById = useMemo(() => {
    const map = new Map<
      string,
      { name: string; color: string; isOptional: boolean }
    >();
    for (const c of state.categories) {
      map.set(c.id, {
        name: c.name,
        color: c.color,
        isOptional: c.isOptional
      });
    }
    return map;
  }, [state.categories]);

  const trackById = useMemo(() => {
    const map = new Map<string, (typeof state.trackItems)[number]>();
    for (const t of state.trackItems) {
      map.set(t.id, t);
    }
    return map;
  }, [state.trackItems]);

  const activeTracks = useMemo(
    () => state.trackItems.filter((t) => t.active),
    [state.trackItems]
  );

  const activeDeadlines = useMemo(
    () => state.deadlineTasks.filter((d) => d.status === 'active'),
    [state.deadlineTasks]
  );

  const dayBlocks = useMemo(
    () =>
      state.scheduledBlocks
        .filter((b) => b.date === date)
        .sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id)),
    [state.scheduledBlocks, date]
  );

  const existingLogsByBlockId = useMemo(() => {
    const map = new Map<string, TimeLogEntry>();
    for (const log of state.timeLogs) {
      if (log.date !== date || !log.blockId) continue;
      const prev = map.get(log.blockId);
      if (!prev || log.createdAt >= prev.createdAt) {
        map.set(log.blockId, log);
      }
    }
    return map;
  }, [state.timeLogs, date]);

  const savedUnplannedLogs = useMemo(
    () =>
      state.timeLogs.filter(
        (log) => log.date === date && log.outcome === 'unplanned'
      ),
    [state.timeLogs, date]
  );

  const isOptionalBlock = (block: ScheduledBlock): boolean => {
    if (block.categoryId && categoryById.get(block.categoryId)?.isOptional) {
      return true;
    }
    if (block.trackItemId && trackById.get(block.trackItemId)?.isOptionalFiller) {
      return true;
    }
    return false;
  };

  // Rebuild drafts whenever the selected date changes or initial IndexedDB load finishes
  useEffect(() => {
    const nextDrafts: Record<string, BlockRowDraft> = {};
    for (const block of dayBlocks) {
      const planned = Math.max(0, block.endMinute - block.startMinute);
      const existing = existingLogsByBlockId.get(block.id);
      const defaultCarry: CarryoverChoice = isOptionalBlock(block)
        ? 'drop'
        : 'ask_later';

      if (existing) {
        const outcome: BlockOutcomeChoice =
          existing.outcome === 'skipped'
            ? 'skipped'
            : existing.outcome === 'partial'
              ? 'partial'
              : 'done';
        nextDrafts[block.id] = {
          outcome,
          actualMinutes: existing.actualMinutes,
          note: existing.note ?? '',
          carryoverAction: defaultCarry
        };
      } else {
        nextDrafts[block.id] = {
          outcome: 'done',
          actualMinutes: planned,
          note: '',
          carryoverAction: defaultCarry
        };
      }
    }
    setDrafts(nextDrafts);
    setUnplannedQueue([]);
    setSubmitResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, isLoading]);

  // Ensure default refId for unplanned form is valid
  useEffect(() => {
    if (unplannedMode === 'track') {
      if (!activeTracks.some((t) => t.id === unplannedRefId)) {
        setUnplannedRefId(activeTracks[0]?.id ?? '');
      }
    } else if (unplannedMode === 'deadline') {
      if (!activeDeadlines.some((d) => d.id === unplannedRefId)) {
        setUnplannedRefId(activeDeadlines[0]?.id ?? '');
      }
    }
  }, [unplannedMode, activeTracks, activeDeadlines, unplannedRefId]);

  const getDraft = (block: ScheduledBlock): BlockRowDraft => {
    const existing = drafts[block.id];
    if (existing) return existing;
    const planned = Math.max(0, block.endMinute - block.startMinute);
    return {
      outcome: 'done',
      actualMinutes: planned,
      note: '',
      carryoverAction: isOptionalBlock(block) ? 'drop' : 'ask_later'
    };
  };

  const updateDraft = (block: ScheduledBlock, patch: Partial<BlockRowDraft>) => {
    setSubmitResult(null);
    setDrafts((prev) => {
      const current = prev[block.id] ?? getDraft(block);
      return {
        ...prev,
        [block.id]: { ...current, ...patch }
      };
    });
  };

  const handleOutcomeChange = (
    block: ScheduledBlock,
    outcome: BlockOutcomeChoice
  ) => {
    const planned = Math.max(0, block.endMinute - block.startMinute);
    const current = getDraft(block);
    if (outcome === 'skipped') {
      updateDraft(block, { outcome, actualMinutes: 0 });
    } else if (outcome === 'done') {
      updateDraft(block, {
        outcome,
        actualMinutes: current.actualMinutes === 0 ? planned : current.actualMinutes
      });
    } else {
      const suggested =
        current.actualMinutes >= planned && planned >= 15
          ? Math.max(15, Math.round(planned / 2 / 15) * 15)
          : current.actualMinutes;
      updateDraft(block, { outcome, actualMinutes: suggested });
    }
  };

  const handleAddUnplanned = () => {
    const safeMinutes = Math.max(1, Math.round(unplannedMinutes));
    let entry: UnplannedLogInput | null = null;

    if (unplannedMode === 'track') {
      const track = activeTracks.find((t) => t.id === unplannedRefId);
      if (!track) return;
      entry = {
        sourceType: 'track',
        categoryId: track.categoryId,
        trackItemId: track.id,
        title: track.name,
        actualMinutes: safeMinutes,
        note: unplannedNote.trim() || undefined
      };
    } else if (unplannedMode === 'deadline') {
      const task = activeDeadlines.find((d) => d.id === unplannedRefId);
      if (!task) return;
      entry = {
        sourceType: 'deadline',
        categoryId: task.categoryId,
        trackItemId: task.trackItemId,
        deadlineTaskId: task.id,
        title: task.title,
        actualMinutes: safeMinutes,
        note: unplannedNote.trim() || undefined
      };
    } else {
      const trimmed = customTitle.trim();
      if (!trimmed) return;
      entry = {
        sourceType: 'track',
        categoryId: customCategoryId || undefined,
        title: trimmed,
        actualMinutes: safeMinutes,
        note: unplannedNote.trim() || undefined
      };
    }

    setUnplannedQueue((prev) => [...prev, entry]);
    setCustomTitle('');
    setUnplannedNote('');
    setUnplannedMinutes(30);
    setShowUnplannedForm(false);
    setSubmitResult(null);
  };

  const handleRemoveQueued = (idx: number) => {
    setUnplannedQueue((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = () => {
    const decisions: CheckInBlockDecision[] = dayBlocks.map((block) => {
      const planned = Math.max(0, block.endMinute - block.startMinute);
      const draft = getDraft(block);
      const actual = Math.max(0, Math.round(draft.actualMinutes));
      const shortfall = Math.max(0, planned - actual);
      return {
        blockId: block.id,
        outcome: draft.outcome,
        actualMinutes: actual,
        note: draft.note.trim() || undefined,
        carryoverAction: shortfall > 0 ? draft.carryoverAction : undefined,
        carriedMinutes:
          shortfall > 0 && draft.carryoverAction === 'carry_over'
            ? shortfall
            : undefined
      };
    });

    const result = submitCheckIn(date, decisions, unplannedQueue);
    setUnplannedQueue([]);
    setSubmitResult(result);
  };

  const yesterday = addDays(today, -1);
  const canAddUnplanned =
    unplannedMode === 'custom'
      ? customTitle.trim().length > 0
      : unplannedRefId.length > 0;

  return (
    <div className="space-y-4 pb-8">
      {/* Header & Date Picker */}
      <header className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-4 space-y-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <ClipboardCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
              گزارش شبانه (Check-in)
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatDisplayDate(date, state.settings.calendarDisplay, {
                includeWeekday: true
              })}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDate(today)}
            className={`min-h-10 rounded-xl border px-3.5 text-xs font-bold transition-colors ${
              date === today
                ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
            }`}
          >
            امروز
          </button>
          <button
            type="button"
            onClick={() => setDate(yesterday)}
            className={`min-h-10 rounded-xl border px-3.5 text-xs font-bold transition-colors ${
              date === yesterday
                ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
            }`}
          >
            دیروز
          </button>
          <input
            type="date"
            dir="ltr"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-h-10 flex-1 min-w-[140px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </header>

      {/* Carryover Banner */}
      <CarryoverBanner />

      {/* Submit Summary Card */}
      {submitResult && (
        <section className="rounded-2xl border border-emerald-500/40 bg-emerald-500/12 dark:bg-emerald-500/15 p-4 space-y-2 shadow-sm">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-300 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                گزارش با موفقیت ثبت شد!
              </h3>
              <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                تغییر در {toPersianDigits(submitResult.replanDiff.changedDays)} روز
                آینده • {toPersianDigits(submitResult.replanDiff.addedBlocks)} بلاک
                اضافه و {toPersianDigits(submitResult.replanDiff.removedBlocks)}{' '}
                بلاک بازچینی شد
              </p>
              {submitResult.newCarryoverPrompts.length > 0 && (
                <p className="text-[11px] text-amber-800 dark:text-amber-300 pt-1">
                  {toPersianDigits(submitResult.newCarryoverPrompts.length)} مورد
                  کسری جدید ایجاد شد؛ می‌توانید همین بالا در بخش «تصمیم درباره
                  کسری‌ها» تعیین تکلیف کنید.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Scheduled Blocks Check-in Rows */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">
            بلاک‌های برنامه‌ریزی‌شده ({toPersianDigits(dayBlocks.length)})
          </h3>
          {dayBlocks.length > 0 && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              زمان واقعی می‌تواند کمتر یا بیشتر از برنامه باشد
            </span>
          )}
        </div>

        {dayBlocks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/50 p-6 text-center space-y-1.5">
            <Sparkles className="mx-auto h-6 w-6 text-slate-400" />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              برای این روز بلاکی ثبت نشده است
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              اگر فعالیت مفیدی انجام دادید، از بخش «فعالیت خارج از برنامه» پایین ثبتش کنید.
            </p>
          </div>
        ) : (
          dayBlocks.map((block) => {
            const planned = Math.max(0, block.endMinute - block.startMinute);
            const draft = getDraft(block);
            const diff = draft.actualMinutes - planned;
            const category = block.categoryId
              ? categoryById.get(block.categoryId)
              : undefined;
            const accentColor = category?.color ?? '#6366f1';
            const previouslyLogged = existingLogsByBlockId.has(block.id);

            return (
              <article
                key={block.id}
                className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 pr-5 space-y-3 shadow-xs"
              >
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-3.5 bottom-3.5 w-1 rounded-full"
                  style={{ backgroundColor: accentColor }}
                />

                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        {formatTimeRange(block.startMinute, block.endMinute)}
                      </span>
                      <span>•</span>
                      <span>برنامه: {formatDurationFa(planned)}</span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                      {block.title}
                    </h4>
                  </div>

                  {previouslyLogged && (
                    <span className="shrink-0 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      قبلاً ثبت شده
                    </span>
                  )}
                </div>

                {/* Outcome Selector */}
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        value: 'done',
                        label: 'انجام شد',
                        activeClass:
                          'border-emerald-500 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                      },
                      {
                        value: 'partial',
                        label: 'ناقص',
                        activeClass:
                          'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                      },
                      {
                        value: 'skipped',
                        label: 'انجام نشد',
                        activeClass:
                          'border-rose-500 bg-rose-500/15 text-rose-800 dark:text-rose-200'
                      }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleOutcomeChange(block, opt.value)}
                      className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                        draft.outcome === opt.value
                          ? opt.activeClass
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Actual Minutes Stepper + Live Diff */}
                <div className="space-y-2 rounded-xl bg-slate-50 dark:bg-slate-950/60 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      زمان واقعی صرف‌شده (دقیقه):
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        diff > 0
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : diff < 0
                            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {diff > 0
                        ? `+${toPersianDigits(diff)} دقیقه بیشتر`
                        : diff < 0
                          ? `-${toPersianDigits(Math.abs(diff))} دقیقه کمتر`
                          : 'دقیقاً طبق برنامه'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft(block, {
                          actualMinutes: Math.max(0, draft.actualMinutes - 15)
                        })
                      }
                      aria-label="کاهش ۱۵ دقیقه"
                      className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      step={5}
                      value={draft.actualMinutes}
                      onChange={(e) =>
                        updateDraft(block, {
                          actualMinutes: Math.max(
                            0,
                            Number(e.target.value) || 0
                          )
                        })
                      }
                      className="min-h-11 flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-center text-sm font-extrabold text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft(block, {
                          actualMinutes: draft.actualMinutes + 15
                        })
                      }
                      aria-label="افزایش ۱۵ دقیقه"
                      className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Shortfall Carryover Choice */}
                {draft.actualMinutes < planned && (
                  <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/8 p-2.5">
                    <p className="text-[11px] font-bold text-amber-800 dark:text-amber-200">
                      با کسری باقی‌مانده ({formatDurationFa(planned - draft.actualMinutes)})
                      چیکار کنم؟
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { value: 'carry_over', label: 'منتقل به آینده' },
                          { value: 'drop', label: 'رها کن' },
                          { value: 'ask_later', label: 'بعداً بپرس' }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            updateDraft(block, { carryoverAction: opt.value })
                          }
                          className={`min-h-10 rounded-lg border px-1.5 text-[11px] font-semibold transition-colors ${
                            draft.carryoverAction === opt.value
                              ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                              : 'border-amber-500/30 bg-white/80 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <input
                  type="text"
                  placeholder="یادداشت کوتاه (اختیاری)..."
                  value={draft.note}
                  onChange={(e) => updateDraft(block, { note: e.target.value })}
                  className="min-h-10 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                />
              </article>
            );
          })
        )}
      </section>

      {/* Unplanned Activities Section */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
            فعالیت‌های خارج از برنامه
          </h3>
          <button
            type="button"
            onClick={() => setShowUnplannedForm((v) => !v)}
            className="min-h-10 inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 transition-colors"
          >
            <PlusCircle className="h-4 w-4" />
            فعالیت خارج از برنامه
          </button>
        </div>

        {/* Previously saved unplanned logs */}
        {savedUnplannedLogs.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              ثبت‌شده در این تاریخ:
            </p>
            {savedUnplannedLogs.map((log) => {
              const cat = log.categoryId
                ? categoryById.get(log.categoryId)
                : undefined;
              return (
                <div
                  key={log.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/8 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {cat && (
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                    )}
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {log.title}
                    </span>
                  </div>
                  <span className="shrink-0 font-bold text-emerald-700 dark:text-emerald-300">
                    {formatDurationFa(log.actualMinutes)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Queued unplanned items */}
        {unplannedQueue.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
              در صف ثبت (با دکمه پایین ذخیره می‌شوند):
            </p>
            {unplannedQueue.map((item, idx) => {
              const cat = item.categoryId
                ? categoryById.get(item.categoryId)
                : undefined;
              return (
                <div
                  key={`${item.title}_${idx}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/8 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {cat && (
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                      )}
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      {formatDurationFa(item.actualMinutes)}
                      {item.note ? ` • ${item.note}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveQueued(idx)}
                    aria-label="حذف مورد"
                    className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Expandable Add Unplanned Form */}
        {showUnplannedForm && (
          <div className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-1">
              {(
                [
                  { value: 'track', label: 'مسیر موجود' },
                  { value: 'deadline', label: 'ددلاین موجود' },
                  { value: 'custom', label: 'عنوان آزاد' }
                ] as const
              ).map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setUnplannedMode(tab.value)}
                  className={`min-h-9 rounded-lg text-[11px] font-bold transition-colors ${
                    unplannedMode === tab.value
                      ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {unplannedMode === 'track' && (
              <select
                value={unplannedRefId}
                onChange={(e) => setUnplannedRefId(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                {activeTracks.length === 0 ? (
                  <option value="">مسیر فعالی موجود نیست</option>
                ) : (
                  activeTracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))
                )}
              </select>
            )}

            {unplannedMode === 'deadline' && (
              <select
                value={unplannedRefId}
                onChange={(e) => setUnplannedRefId(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
              >
                {activeDeadlines.length === 0 ? (
                  <option value="">ددلاین فعالی موجود نیست</option>
                ) : (
                  activeDeadlines.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))
                )}
              </select>
            )}

            {unplannedMode === 'custom' && (
              <div className="space-y-2">
                <input
                  type="text"
                  placeholder="عنوان فعالیت خارج از برنامه..."
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
                <select
                  value={customCategoryId}
                  onChange={(e) => setCustomCategoryId(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="">دسته‌بندی (اختیاری)</option>
                  {state.categories
                    .filter((c) => !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setUnplannedMinutes((m) => Math.max(5, m - 15))
                }
                aria-label="کاهش ۱۵ دقیقه"
                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="number"
                min={1}
                step={5}
                value={unplannedMinutes}
                onChange={(e) =>
                  setUnplannedMinutes(
                    Math.max(1, Number(e.target.value) || 1)
                  )
                }
                className="min-h-10 flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-center text-xs font-bold text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setUnplannedMinutes((m) => m + 15)}
                aria-label="افزایش ۱۵ دقیقه"
                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                <Plus className="h-4 w-4" />
              </button>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                دقیقه
              </span>
            </div>

            <input
              type="text"
              placeholder="یادداشت کوتاه (اختیاری)..."
              value={unplannedNote}
              onChange={(e) => setUnplannedNote(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />

            <button
              type="button"
              disabled={!canAddUnplanned}
              onClick={handleAddUnplanned}
              className="min-h-11 w-full rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-50 text-xs font-bold text-white transition-colors"
            >
              افزودن به لیست گزارش
            </button>
          </div>
        )}
      </section>

      {/* Primary Submit CTA */}
      <button
        type="button"
        onClick={handleSubmit}
        className="min-h-13 w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 px-4 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-indigo-500/25 transition-colors"
      >
        <CheckCircle2 className="h-5 w-5 shrink-0" />
        <span>ثبت گزارش و ری‌پلن روزهای آینده</span>
      </button>
    </div>
  );
};
