import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Feather,
  Plus,
  RotateCcw,
  Scissors,
  Trash2,
  Zap
} from 'lucide-react';
import type { EnergyLevel, TimeWindow } from '../types/domain';
import { usePlanner } from '../store/PlannerContext';
import {
  formatDisplayDate,
  formatDurationCompact,
  generateId,
  getDayOfWeek
} from '../utils/date';
import { BottomSheet, minuteToTimeInput, resolveTimeWindowMinutes, timeInputToMinute } from './ui';

interface EditableWindowRow {
  id: string;
  startHHMM: string;
  startPostMidnight: boolean;
  endHHMM: string;
  endPostMidnight: boolean;
  energy: EnergyLevel;
  label: string;
}

function toEditableRow(w: TimeWindow): EditableWindowRow {
  const start = minuteToTimeInput(w.startMinute);
  const end = minuteToTimeInput(w.endMinute);
  return {
    id: w.id,
    startHHMM: start.hhmm,
    startPostMidnight: start.postMidnight,
    endHHMM: end.hhmm,
    endPostMidnight: end.postMidnight,
    energy: w.energy,
    label: w.label ?? ''
  };
}

function computeRowMinutes(row: EditableWindowRow): {
  startMinute: number;
  endMinute: number;
} {
  if (row.startPostMidnight && row.endPostMidnight) {
    return resolveTimeWindowMinutes(row.startHHMM, row.endHHMM, true);
  }
  if (!row.startPostMidnight && !row.endPostMidnight) {
    return resolveTimeWindowMinutes(row.startHHMM, row.endHHMM, false);
  }
  return {
    startMinute: timeInputToMinute(row.startHHMM, row.startPostMidnight),
    endMinute: timeInputToMinute(row.endHHMM, row.endPostMidnight)
  };
}

const ENERGY_OPTIONS: Array<{ value: EnergyLevel; label: string }> = [
  { value: 'light', label: 'سبک' },
  { value: 'medium', label: 'متوسط' },
  { value: 'deep', label: 'عمیق' }
];

export const DisruptionModal: React.FC<{
  open: boolean;
  date: string;
  onClose: () => void;
}> = ({ open, date, onClose }) => {
  const { state, setDayOverride } = usePlanner();
  const [rows, setRows] = useState<EditableWindowRow[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const existingOverride = state.dayOverrides[date];
  const weekday = getDayOfWeek(date);
  const defaultWindows = useMemo(
    () => state.weeklyAvailability[weekday] ?? [],
    [state.weeklyAvailability, weekday]
  );

  useEffect(() => {
    if (!open) return;
    setValidationError(null);
    if (existingOverride && existingOverride.mode === 'custom_windows') {
      setRows(existingOverride.windows.map(toEditableRow));
    } else if (existingOverride && existingOverride.mode === 'unavailable') {
      setRows([]);
    } else {
      setRows(defaultWindows.map(toEditableRow));
    }
  }, [open, date, existingOverride, defaultWindows]);

  const applyUnavailable = () => {
    setDayOverride(date, {
      date,
      mode: 'unavailable',
      windows: [],
      note: 'امروز ظرفیت خالی نیست'
    });
    onClose();
  };

  const applyOneHourLight = () => {
    setDayOverride(date, {
      date,
      mode: 'custom_windows',
      windows: [
        {
          id: generateId('win_ovr'),
          startMinute: 1320,
          endMinute: 1380,
          energy: 'light',
          label: '۱ ساعت سبک (روز خسته)'
        }
      ],
      note: 'فقط ۱ ساعت سبک'
    });
    onClose();
  };

  const applyTwoHoursMedium = () => {
    setDayOverride(date, {
      date,
      mode: 'custom_windows',
      windows: [
        {
          id: generateId('win_ovr'),
          startMinute: 1200,
          endMinute: 1320,
          energy: 'medium',
          label: '۲ ساعت متوسط (اضطراری)'
        }
      ],
      note: 'فقط ۲ ساعت متوسط'
    });
    onClose();
  };

  const applyHalfCapacity = () => {
    if (defaultWindows.length === 0) {
      applyUnavailable();
      return;
    }
    const halved: TimeWindow[] = defaultWindows
      .filter((w) => w.endMinute > w.startMinute)
      .map((w) => {
        const dur = w.endMinute - w.startMinute;
        const halfDur = Math.min(
          dur,
          Math.max(15, Math.round(dur / 2 / 15) * 15)
        );
        return {
          id: generateId('win_ovr'),
          startMinute: w.startMinute,
          endMinute: w.startMinute + halfDur,
          energy: w.energy,
          label: w.label ? `${w.label} (نصف ظرفیت)` : 'نصف ظرفیت معمول'
        };
      });
    setDayOverride(date, {
      date,
      mode: 'custom_windows',
      windows: halved,
      note: 'نصف ظرفیت معمول امروز'
    });
    onClose();
  };

  const handleRestoreDefault = () => {
    setDayOverride(date, null);
    onClose();
  };

  const updateRow = (id: string, patch: Partial<EditableWindowRow>) => {
    setValidationError(null);
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row))
    );
  };

  const addRow = () => {
    setValidationError(null);
    setRows((prev) => [
      ...prev,
      {
        id: generateId('win_ovr'),
        startHHMM: '19:00',
        startPostMidnight: false,
        endHHMM: '21:00',
        endPostMidnight: false,
        energy: 'medium',
        label: ''
      }
    ]);
  };

  const removeRow = (id: string) => {
    setValidationError(null);
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const handleApplyCustom = () => {
    if (rows.length === 0) {
      setDayOverride(date, {
        date,
        mode: 'unavailable',
        windows: [],
        note: 'بدون بازه خالی (تنظیم دستی)'
      });
      onClose();
      return;
    }

    const parsed: TimeWindow[] = [];
    for (const row of rows) {
      const { startMinute, endMinute } = computeRowMinutes(row);
      if (endMinute <= startMinute) {
        setValidationError(
          'ساعت پایان باید بعد از ساعت شروع باشد. اگر بازه به بعد از نیمه‌شب می‌رسد، گزینه «بامداد» را تیک بزنید.'
        );
        return;
      }
      parsed.push({
        id: row.id || generateId('win_ovr'),
        startMinute,
        endMinute,
        energy: row.energy,
        label: row.label.trim() || undefined
      });
    }

    setDayOverride(date, {
      date,
      mode: 'custom_windows',
      windows: parsed,
      note: 'بازه‌های زمانی سفارشی'
    });
    onClose();
  };

  const defaultTotalMinutes = defaultWindows.reduce(
    (sum, w) => sum + Math.max(0, w.endMinute - w.startMinute),
    0
  );

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="برنامه امروز به‌هم ریخت؟"
      subtitle={formatDisplayDate(date, state.settings.calendarDisplay, {
        includeWeekday: true
      })}
    >
      {existingOverride && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
              ظرفیت این روز تغییر داده شده
            </p>
            <p className="text-[11px] text-amber-700/90 dark:text-amber-300/90 truncate">
              {existingOverride.note ||
                (existingOverride.mode === 'unavailable'
                  ? 'بدون ظرفیت خالی'
                  : 'بازه‌های سفارشی فعال')}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRestoreDefault}
            className="min-h-10 shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/40 px-3 text-[11px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/15 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            بازگردانی
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        <h4 className="text-xs font-bold text-slate-600 dark:text-slate-400">
          انتخاب سریع سناریو (ری‌پلن فوری)
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={applyUnavailable}
            className="min-h-12 flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-3 text-right transition-colors"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-300">
              <Ban className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-rose-800 dark:text-rose-200">
                امروز کامل پرید (۰ ساعت)
              </p>
              <p className="text-[11px] text-rose-700/80 dark:text-rose-300/80">
                همه کارها به روزهای بعد منتقل می‌شوند
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={applyOneHourLight}
            className="min-h-12 flex items-center gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-3.5 py-3 text-right transition-colors"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-600 dark:text-sky-300">
              <Feather className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-sky-800 dark:text-sky-200">
                فقط ۱ ساعت سبک (خسته)
              </p>
              <p className="text-[11px] text-sky-700/80 dark:text-sky-300/80">
                ۲۲:۰۰ تا ۲۳:۰۰ • انرژی سبک
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={applyTwoHoursMedium}
            className="min-h-12 flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-3.5 py-3 text-right transition-colors"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300">
              <Zap className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                فقط ۲ ساعت متوسط
              </p>
              <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
                ۲۰:۰۰ تا ۲۲:۰۰ • انرژی متوسط
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={applyHalfCapacity}
            className="min-h-12 flex items-center gap-3 rounded-2xl border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 px-3.5 py-3 text-right transition-colors"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-600 dark:text-indigo-300">
              <Scissors className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-indigo-800 dark:text-indigo-200">
                نصف ظرفیت معمول امروز
              </p>
              <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
                {defaultTotalMinutes > 0
                  ? `حدود ${formatDurationCompact(defaultTotalMinutes / 2)} با حفظ سطح انرژی`
                  : 'ظرفیت پیش‌فرض صفر است'}
              </p>
            </div>
          </button>
        </div>
      </div>

      <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
            ویرایش دقیق بازه‌های زمانی این روز
          </h4>
          <button
            type="button"
            onClick={addRow}
            className="min-h-9 inline-flex items-center gap-1 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            افزودن بازه
          </button>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            هیچ بازه زمانی برای این روز تعریف نشده است (روز به‌عنوان بدون ظرفیت ثبت می‌شود).
          </div>
        ) : (
          <div className="space-y-2.5">
            {rows.map((row) => {
              const { startMinute, endMinute } = computeRowMinutes(row);
              const invalid = endMinute <= startMinute;
              return (
                <div
                  key={row.id}
                  className={`rounded-2xl border p-3 space-y-2.5 ${
                    invalid
                      ? 'border-rose-500/50 bg-rose-500/5'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
                  }`}
                >
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        شروع
                      </label>
                      <input
                        type="time"
                        dir="ltr"
                        value={row.startHHMM}
                        onChange={(e) =>
                          updateRow(row.id, { startHHMM: e.target.value })
                        }
                        className="min-h-10 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={row.startPostMidnight}
                          onChange={(e) =>
                            updateRow(row.id, {
                              startPostMidnight: e.target.checked
                            })
                          }
                          className="h-3.5 w-3.5 rounded border-slate-400 accent-indigo-600"
                        />
                        بعد از نیمه‌شب (بامداد)
                      </label>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        پایان
                      </label>
                      <input
                        type="time"
                        dir="ltr"
                        value={row.endHHMM}
                        onChange={(e) =>
                          updateRow(row.id, { endHHMM: e.target.value })
                        }
                        className="min-h-10 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={row.endPostMidnight}
                          onChange={(e) =>
                            updateRow(row.id, {
                              endPostMidnight: e.target.checked
                            })
                          }
                          className="h-3.5 w-3.5 rounded border-slate-400 accent-indigo-600"
                        />
                        بعد از نیمه‌شب (بامداد)
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-1">
                      {ENERGY_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => updateRow(row.id, { energy: opt.value })}
                          className={`min-h-8 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                            row.energy === opt.value
                              ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeRow(row.id)}
                      aria-label="حذف بازه"
                      className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <input
                    type="text"
                    placeholder="برچسب دلخواه (مثلاً وقت عصر بعد از کار)"
                    value={row.label}
                    onChange={(e) =>
                      updateRow(row.id, { label: e.target.value })
                    }
                    className="min-h-9 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        )}

        {validationError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={handleApplyCustom}
            className="min-h-12 w-full rounded-2xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-sm font-bold text-white shadow-md transition-colors"
          >
            اعمال و ری‌پلن فوری
          </button>

          {existingOverride && (
            <button
              type="button"
              onClick={handleRestoreDefault}
              className="min-h-11 w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
              بازگردانی به ظرفیت عادی این روز
            </button>
          )}
        </div>
      </div>
    </BottomSheet>
  );
};
