import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Info,
  Minus,
  Pin,
  PinOff,
  Plus,
  Save,
  Trash2
} from 'lucide-react';
import type { ScheduledBlock } from '../types/domain';
import { usePlanner } from '../store/PlannerContext';
import {
  addDays,
  formatDisplayDate,
  formatDurationFa,
  formatTimeRange
} from '../utils/date';
import {
  BottomSheet,
  EnergyBadge,
  minuteToTimeInput,
  timeInputToMinute
} from './ui';

const DURATION_PRESETS = [30, 45, 60, 90, 120];

const STATUS_LABELS_FA: Record<ScheduledBlock['status'], string> = {
  planned: 'برنامه‌ریزی‌شده',
  done: 'انجام شده',
  partial: 'ناقص',
  skipped: 'انجام نشده'
};

export const BlockEditorSheet: React.FC<{
  block: ScheduledBlock | null;
  onClose: () => void;
}> = ({ block, onClose }) => {
  const { state, today, moveOrEditBlock, togglePinBlock, deleteBlock } =
    usePlanner();

  const [date, setDate] = useState(today);
  const [startHHMM, setStartHHMM] = useState('18:00');
  const [postMidnight, setPostMidnight] = useState(false);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [isPinned, setIsPinned] = useState(true);
  const [autoReplan, setAutoReplan] = useState(true);
  const editedTimeOrDateRef = useRef(false);

  useEffect(() => {
    if (!block) return;
    const start = minuteToTimeInput(block.startMinute);
    setDate(block.date);
    setStartHHMM(start.hhmm);
    setPostMidnight(start.postMidnight);
    setDurationMinutes(Math.max(15, block.endMinute - block.startMinute));
    setIsPinned(block.isPinned);
    setAutoReplan(true);
    editedTimeOrDateRef.current = false;
  }, [block]);

  const category = useMemo(() => {
    if (!block?.categoryId) return undefined;
    return state.categories.find((c) => c.id === block.categoryId);
  }, [block, state.categories]);

  const computedStart = timeInputToMinute(startHHMM, postMidnight);
  const computedEnd = computedStart + durationMinutes;

  const markTimeEdited = () => {
    if (!editedTimeOrDateRef.current) {
      editedTimeOrDateRef.current = true;
      setIsPinned(true);
    }
  };

  const handleSave = () => {
    if (!block) return;
    moveOrEditBlock(
      block.id,
      {
        date,
        startMinute: computedStart,
        endMinute: computedEnd,
        isPinned
      },
      autoReplan
    );
    onClose();
  };

  const handleQuickTogglePin = () => {
    if (!block) return;
    togglePinBlock(block.id);
    onClose();
  };

  const handleDelete = () => {
    if (!block) return;
    deleteBlock(block.id, true);
    onClose();
  };

  return (
    <BottomSheet
      open={block !== null}
      onClose={onClose}
      title={block?.title ?? 'ویرایش بلاک'}
      subtitle={
        block
          ? `${formatDisplayDate(block.date, state.settings.calendarDisplay, {
              includeWeekday: true
            })} • ${formatTimeRange(block.startMinute, block.endMinute)}`
          : undefined
      }
    >
      {block && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {category && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: category.color }}
                />
                {category.name}
              </span>
            )}
            <EnergyBadge energy={block.energy} compact />
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              {block.sourceType === 'deadline' ? 'کار ددلاین‌دار' : 'مسیر مستمر'}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                block.isPinned
                  ? 'border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              {block.isPinned ? (
                <>
                  <Pin className="h-3 w-3" />
                  قفل‌شده
                </>
              ) : (
                <>
                  <PinOff className="h-3 w-3" />
                  انعطاف‌پذیر
                </>
              )}
            </span>
          </div>

          <div className="flex items-start gap-2 rounded-2xl border border-indigo-500/20 bg-indigo-500/8 p-3 text-xs text-slate-700 dark:text-slate-300">
            <Info className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-indigo-800 dark:text-indigo-300">
                دلیل زمان‌بندی دترمینیستیک:
              </p>
              <p className="leading-relaxed">{block.reason}</p>
              {block.status !== 'planned' && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1">
                  وضعیت ثبت‌شده فعلی: {STATUS_LABELS_FA[block.status]}
                </p>
              )}
            </div>
          </div>

          {/* Date selection */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              تاریخ بلاک
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'امروز', value: today },
                { label: 'فردا', value: addDays(today, 1) },
                { label: 'پس‌فردا', value: addDays(today, 2) }
              ].map((pill) => (
                <button
                  key={pill.value}
                  type="button"
                  onClick={() => {
                    setDate(pill.value);
                    markTimeEdited();
                  }}
                  className={`min-h-10 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
                    date === pill.value
                      ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <input
              type="date"
              dir="ltr"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                markTimeEdited();
              }}
              className="min-h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          {/* Start time */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                ساعت شروع
              </label>
              <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                {formatTimeRange(computedStart, computedEnd)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="time"
                dir="ltr"
                value={startHHMM}
                onChange={(e) => {
                  setStartHHMM(e.target.value);
                  markTimeEdited();
                }}
                className="min-h-11 flex-1 min-w-[130px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <label className="min-h-11 inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={postMidnight}
                  onChange={(e) => {
                    setPostMidnight(e.target.checked);
                    markTimeEdited();
                  }}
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
                {formatDurationFa(durationMinutes)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDurationMinutes((d) => Math.max(15, d - 15));
                  markTimeEdited();
                }}
                aria-label="کاهش ۱۵ دقیقه"
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="number"
                min={15}
                max={480}
                step={15}
                value={durationMinutes}
                onChange={(e) => {
                  setDurationMinutes(
                    Math.min(480, Math.max(15, Number(e.target.value) || 15))
                  );
                  markTimeEdited();
                }}
                className="min-h-11 flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-center text-sm font-bold text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setDurationMinutes((d) => Math.min(480, d + 15));
                  markTimeEdited();
                }}
                aria-label="افزایش ۱۵ دقیقه"
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setDurationMinutes(preset);
                    markTimeEdited();
                  }}
                  className={`min-h-9 flex-1 min-w-[54px] rounded-xl border px-2 text-[11px] font-semibold transition-colors ${
                    durationMinutes === preset
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {formatDurationFa(preset)}
                </button>
              ))}
            </div>
          </div>

          {/* Pin & Replan Toggles */}
          <div className="space-y-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
            <label className="flex items-center justify-between gap-3 min-h-10 cursor-pointer select-none">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                قفل روی همین زمان (در ری‌پلن جابه‌جا نشه)
              </span>
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-slate-400 accent-indigo-600"
              />
            </label>
            <div className="border-t border-slate-200 dark:border-slate-800" />
            <label className="flex items-center justify-between gap-3 min-h-10 cursor-pointer select-none">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                بعد از ذخیره بقیه برنامه ری‌پلن شود
              </span>
              <input
                type="checkbox"
                checked={autoReplan}
                onChange={(e) => setAutoReplan(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-slate-400 accent-indigo-600"
              />
            </label>
          </div>

          {/* Actions */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={handleSave}
              className="min-h-12 w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-sm font-bold text-white shadow-md transition-colors"
            >
              <Save className="h-4 w-4" />
              ذخیره تغییرات
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleQuickTogglePin}
                className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {block.isPinned ? (
                  <>
                    <PinOff className="h-4 w-4 text-amber-500" />
                    باز کردن پین
                  </>
                ) : (
                  <>
                    <Pin className="h-4 w-4 text-amber-500" />
                    قفل کردن پین
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDelete}
                className="min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                حذف بلاک
              </button>
            </div>
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
