import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Database,
  Download,
  Eye,
  EyeOff,
  Github,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sun,
  Trash2,
  Upload
} from 'lucide-react';
import type { DayOfWeek, EnergyLevel, TimeWindow } from '../types/domain';
import { usePlanner } from '../store/PlannerContext';
import { BottomSheet, EnergyBadge, minuteToTimeInput, timeInputToMinute } from './ui';
import {
  DAY_LABELS_FA,
  DAY_ORDER,
  ENERGY_LABELS_FA,
  formatDurationCompact,
  formatDurationFa,
  formatTimeRange,
  generateId,
  toPersianDigits
} from '../utils/date';

const ENERGY_OPTIONS: EnergyLevel[] = ['light', 'medium', 'deep'];
const HORIZON_OPTIONS = [7, 14, 21, 30] as const;
const BUFFER_OPTIONS = [0, 5, 10, 15] as const;

interface WindowDraft {
  id: string;
  startHhmm: string;
  endHhmm: string;
  postMidnight: boolean;
  /** True when an existing window started before midnight (e.g. 23:00) and ended past midnight (e.g. 01:00) */
  endCrossesMidnight: boolean;
  energy: EnergyLevel;
  label: string;
}

function formatBytesCompact(bytes?: number): string | null {
  if (bytes === undefined || bytes < 0) return null;
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits(Math.round(bytes / 1024))} کیلوبایت`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(1))} مگابایت`;
}

function formatIsoFa(iso?: string): string {
  if (!iso) return 'هنوز انجام نشده';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function resolveDraftMinutes(draft: WindowDraft): { startMinute: number; endMinute: number } {
  const startMinute = timeInputToMinute(draft.startHhmm, draft.postMidnight);
  let endMinute = timeInputToMinute(
    draft.endHhmm,
    draft.postMidnight || draft.endCrossesMidnight
  );
  if (!draft.postMidnight && !draft.endCrossesMidnight && endMinute <= startMinute && draft.endHhmm === '00:00') {
    endMinute = 1440;
  }
  return { startMinute, endMinute };
}

export const SettingsView: React.FC = () => {
  const {
    state,
    today,
    storageInfo,
    syncStatus,
    showToast,
    updateDayAvailability,
    updateSettings,
    updateGistSyncConfig,
    pushToGist,
    pullFromGist,
    exportJson,
    importJson,
    resetToDefaultSeed
  } = usePlanner();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showToken, setShowToken] = useState(false);

  // Day availability editor sheet
  const [editingDay, setEditingDay] = useState<DayOfWeek | null>(null);
  const [windowDrafts, setWindowDrafts] = useState<WindowDraft[]>([]);
  const [windowError, setWindowError] = useState<string | null>(null);

  const totalWeeklyFreeMinutes = useMemo(() => {
    let sum = 0;
    for (const day of DAY_ORDER) {
      for (const win of state.weeklyAvailability[day] ?? []) {
        sum += Math.max(0, win.endMinute - win.startMinute);
      }
    }
    return sum;
  }, [state.weeklyAvailability]);

  const openDayEditor = (day: DayOfWeek) => {
    setWindowError(null);
    const existing = state.weeklyAvailability[day] ?? [];
    const drafts: WindowDraft[] = existing
      .slice()
      .sort((a, b) => a.startMinute - b.startMinute)
      .map((w) => {
        const s = minuteToTimeInput(w.startMinute);
        const e = minuteToTimeInput(w.endMinute);
        return {
          id: w.id,
          startHhmm: s.hhmm,
          endHhmm: e.hhmm,
          postMidnight: s.postMidnight,
          endCrossesMidnight: !s.postMidnight && e.postMidnight,
          energy: w.energy,
          label: w.label ?? ''
        };
      });
    setWindowDrafts(drafts);
    setEditingDay(day);
  };

  const addDraftWindow = () => {
    setWindowError(null);
    setWindowDrafts((prev) => [
      ...prev,
      {
        id: generateId('win'),
        startHhmm: '18:00',
        endHhmm: '20:00',
        postMidnight: false,
        endCrossesMidnight: false,
        energy: 'medium',
        label: ''
      }
    ]);
  };

  const updateDraftWindow = (id: string, patch: Partial<WindowDraft>) => {
    setWindowError(null);
    setWindowDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const removeDraftWindow = (id: string) => {
    setWindowError(null);
    setWindowDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const handleSaveDayAvailability = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDay) return;

    const resolved: TimeWindow[] = [];
    for (let i = 0; i < windowDrafts.length; i++) {
      const draft = windowDrafts[i];
      const { startMinute, endMinute } = resolveDraftMinutes(draft);
      if (endMinute <= startMinute) {
        setWindowError(
          `در بازه ${toPersianDigits(i + 1)}، ساعت پایان باید بعد از ساعت شروع باشد. برای بامداد تیک «بعد از نیمه‌شب» را بزنید.`
        );
        return;
      }
      if (endMinute > 1680) {
        setWindowError(
          `در بازه ${toPersianDigits(i + 1)}، ساعت پایان نمی‌تواند از ۰۴:۰۰ بامداد فراتر برود.`
        );
        return;
      }
      resolved.push({
        id: draft.id,
        startMinute,
        endMinute,
        energy: draft.energy,
        label: draft.label.trim() || undefined
      });
    }

    resolved.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    updateDayAvailability(editingDay, resolved);
    setEditingDay(null);
  };

  // GitHub Gist handlers
  const { gistSync } = state.settings;
  const isSyncing = syncStatus !== 'idle';

  const handlePush = async () => {
    try {
      await pushToGist();
    } catch {
      // Toast and lastSyncError already handled by context
    }
  };

  const handlePull = async () => {
    const confirmed = window.confirm(
      'با دریافت از گیت‌هاب، داده‌های فعلی این دستگاه با آخرین نسخه ذخیره‌شده روی Gist جایگزین می‌شود. ادامه می‌دهید؟'
    );
    if (!confirmed) return;
    try {
      await pullFromGist();
    } catch {
      // Toast and lastSyncError already handled by context
    }
  };

  // JSON Backup handlers
  const handleDownloadJson = () => {
    try {
      const jsonText = exportJson();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `zaman-yar-backup-${today}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      showToast('فایل بکاپ JSON دانلود شد');
    } catch {
      showToast('خطا در ساخت فایل بکاپ JSON');
    }
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        if (!text.trim()) {
          showToast('فایل انتخاب‌شده خالی است');
          return;
        }
        importJson(text);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'فایل بکاپ JSON معتبر نیست';
        showToast(msg);
      }
    };
    reader.onerror = () => {
      showToast('خطا در خواندن فایل انتخاب‌شده');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleReset = () => {
    const confirmed = window.confirm(
      'همه دسته‌ها، اهداف، برنامه و گزارش‌های لوکال به حالت پیش‌فرض اولیه بازنشانی می‌شوند. مطمئن هستید؟'
    );
    if (!confirmed) return;
    resetToDefaultSeed();
  };

  const usageLabel = formatBytesCompact(storageInfo?.usageBytes);
  const inputClass =
    'w-full min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500';

  return (
    <div className="space-y-4 pb-6">
      {/* Section 1: Weekly Availability */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-indigo-500" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                الگوی ظرفیت زمانی هفته
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                مجموع آزاد هفتگی: {formatDurationFa(totalWeeklyFreeMinutes)}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-1 text-xs font-bold text-indigo-700 dark:text-indigo-300">
            {formatDurationCompact(totalWeeklyFreeMinutes)}/هفته
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
          {DAY_ORDER.map((day) => {
            const windows = (state.weeklyAvailability[day] ?? [])
              .slice()
              .sort((a, b) => a.startMinute - b.startMinute);
            const dayTotal = windows.reduce(
              (acc, w) => acc + Math.max(0, w.endMinute - w.startMinute),
              0
            );

            return (
              <div key={day} className="p-3.5 sm:px-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {DAY_LABELS_FA[day]}
                    </span>
                    <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {dayTotal > 0 ? formatDurationCompact(dayTotal) : 'بدون ظرفیت'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDayEditor(day)}
                    className="min-h-11 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 hover:bg-indigo-500/5 px-3 inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>ویرایش</span>
                  </button>
                </div>

                {windows.length === 0 ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    زمانی برای این روز تعریف نشده است.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {windows.map((w) => (
                      <div
                        key={w.id}
                        className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {formatTimeRange(w.startMinute, w.endMinute)}
                        </span>
                        <EnergyBadge energy={w.energy} compact />
                        {w.label && (
                          <span className="text-slate-500 dark:text-slate-400">· {w.label}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Engine & Appearance Settings */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-indigo-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            تنظیمات موتور و ظاهر
          </h2>
        </div>

        {/* Theme toggle */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            ظاهر برنامه
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateSettings({ theme: 'dark' })}
              className={`min-h-11 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold transition-colors ${
                state.settings.theme === 'dark'
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Moon className="h-4 w-4" />
              <span>حالت تاریک</span>
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ theme: 'light' })}
              className={`min-h-11 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold transition-colors ${
                state.settings.theme === 'light'
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Sun className="h-4 w-4" />
              <span>حالت روشن</span>
            </button>
          </div>
        </div>

        {/* Calendar display toggle */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            نوع نمایش تقویم
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateSettings({ calendarDisplay: 'persian' })}
              className={`min-h-11 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold transition-colors ${
                state.settings.calendarDisplay === 'persian'
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Calendar className="h-4 w-4" />
              <span>تقویم شمسی</span>
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ calendarDisplay: 'gregorian' })}
              className={`min-h-11 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold transition-colors ${
                state.settings.calendarDisplay === 'gregorian'
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Calendar className="h-4 w-4" />
              <span>تقویم میلادی</span>
            </button>
          </div>
        </div>

        {/* Horizon days chips */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            افق زمان‌بندی خودکار (روز)
          </span>
          <div className="grid grid-cols-4 gap-2">
            {HORIZON_OPTIONS.map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => updateSettings({ horizonDays: days })}
                className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                  state.settings.horizonDays === days
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                {toPersianDigits(days)} روز
              </button>
            ))}
          </div>
        </div>

        {/* Buffer minutes chips */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            فاصله استراحت بین بلاک‌ها (دقیقه)
          </span>
          <div className="grid grid-cols-4 gap-2">
            {BUFFER_OPTIONS.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => updateSettings({ bufferMinutes: mins })}
                className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                  state.settings.bufferMinutes === mins
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                {mins === 0 ? 'بدون فاصله' : `${toPersianDigits(mins)} دقیقه`}
              </button>
            ))}
          </div>
        </div>

        {/* Fill optional time toggle */}
        <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-3 cursor-pointer min-h-11">
          <div>
            <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
              پر کردن زمان‌های خالی با تفریحات سالم
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              پس از تامین اهداف اصلی، موارد اختیاری زمان‌های باقی‌مانده را پر می‌کنند.
            </p>
          </div>
          <input
            type="checkbox"
            checked={state.settings.fillOptionalTime}
            onChange={(e) => updateSettings({ fillOptionalTime: e.target.checked })}
            className="h-5 w-5 accent-indigo-600 shrink-0"
          />
        </label>
      </section>

      {/* Section 3: GitHub Private Gist Sync */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Github className="h-4 w-4 text-indigo-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            همگام‌سازی و نگهداری تاریخچه روی گیت‌هاب (Private Gist)
          </h2>
        </div>

        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 rounded-xl border border-indigo-500/20 bg-indigo-500/5 dark:bg-indigo-500/10 p-3">
          دیتای شما لوکال در IndexedDB با ظرفیت چندساله نگهداری می‌شه و با اتصال به Private Gist
          گیت‌هاب، لاگ‌ها به‌تفکیک سال (
          <code dir="ltr" className="font-mono text-[11px]">
            planner-logs-YYYY.json
          </code>
          ) به‌صورت رایگان و خصوصی بکاپ می‌شن.
        </p>

        {/* Local Storage Status */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {storageInfo?.persisted ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Database className="h-3.5 w-3.5 text-amber-500" />
              )}
              <span>وضعیت حافظه لوکال</span>
            </div>
            <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
              {storageInfo?.persisted ? 'ذخیره‌سازی ماندگار فعال' : 'حافظه استاندارد مرورگر'}
            </p>
            {usageLabel && (
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                مصرف فعلی: {usageLabel}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Database className="h-3.5 w-3.5 text-indigo-500" />
              <span>تعداد لاگ‌های ثبت‌شده</span>
            </div>
            <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
              {toPersianDigits(state.timeLogs.length)} رکورد
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              آماده آرشیو سالانه
            </p>
          </div>
        </div>

        {/* Token Input */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="gist-token"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              GitHub Personal Access Token
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              فقط دسترسی <code className="font-mono">gist</code>
            </span>
          </div>
          <div className="relative">
            <input
              id="gist-token"
              type={showToken ? 'text' : 'password'}
              dir="ltr"
              value={gistSync.token}
              onChange={(e) => updateGistSyncConfig({ token: e.target.value })}
              placeholder="ghp_..."
              autoComplete="off"
              className={`${inputClass} pl-11 font-mono text-xs`}
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              aria-label={showToken ? 'مخفی کردن توکن' : 'نمایش توکن'}
              className="absolute left-1 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Gist ID Input */}
        <div className="space-y-1.5">
          <label
            htmlFor="gist-id"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            شناسه Gist (اختیاری — در اولین ارسال به‌صورت خودکار ساخته می‌شود)
          </label>
          <input
            id="gist-id"
            type="text"
            dir="ltr"
            value={gistSync.gistId}
            onChange={(e) => updateGistSyncConfig({ gistId: e.target.value.trim() })}
            placeholder="a1b2c3d4e5f6..."
            className={`${inputClass} font-mono text-xs`}
          />
        </div>

        {/* Auto-sync toggle */}
        <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-3 cursor-pointer min-h-11">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            همگام‌سازی خودکار پس از تغییرات
          </span>
          <input
            type="checkbox"
            checked={gistSync.autoSync}
            onChange={(e) => updateGistSyncConfig({ autoSync: e.target.checked })}
            className="h-5 w-5 accent-indigo-600"
          />
        </label>

        {/* Push / Pull Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isSyncing || !gistSync.token.trim()}
            onClick={() => void handlePush()}
            className="min-h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${syncStatus === 'pushing' ? 'animate-spin' : ''}`} />
            <span>
              {syncStatus === 'pushing' ? 'در حال ارسال...' : 'ارسال به گیت‌هاب (Push)'}
            </span>
          </button>

          <button
            type="button"
            disabled={isSyncing || !gistSync.token.trim() || !gistSync.gistId.trim()}
            onClick={() => void handlePull()}
            className="min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${syncStatus === 'pulling' ? 'animate-spin' : ''}`} />
            <span>
              {syncStatus === 'pulling' ? 'در حال دریافت...' : 'دریافت از گیت‌هاب (Pull)'}
            </span>
          </button>
        </div>

        {/* Last Sync Status */}
        <div className="space-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <CheckCircle2
              className={`h-3.5 w-3.5 ${
                gistSync.lastSyncedAt ? 'text-emerald-500' : 'text-slate-400'
              }`}
            />
            <span>آخرین همگام‌سازی: {formatIsoFa(gistSync.lastSyncedAt)}</span>
          </div>

          {gistSync.lastSyncError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="break-words">{gistSync.lastSyncError}</span>
            </div>
          )}
        </div>
      </section>

      {/* Section 4: JSON Backup & Reset */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-indigo-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            بکاپ JSON و بازنشانی
          </h2>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportFileChange}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleDownloadJson}
            className="min-h-11 rounded-xl border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/15 text-xs font-bold text-indigo-700 dark:text-indigo-200 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="h-4 w-4" />
            <span>دانلود فایل بکاپ JSON</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Upload className="h-4 w-4" />
            <span>بازیابی از فایل JSON</span>
          </button>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <button
            type="button"
            onClick={handleReset}
            className="w-full min-h-11 rounded-xl border border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/15 text-xs font-bold text-rose-600 dark:text-rose-300 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RotateCcw className="h-4 w-4" />
            <span>بازنشانی به برنامه پیش‌فرض اولیه</span>
          </button>
        </div>
      </section>

      {/* BottomSheet: Day Availability Editor */}
      <BottomSheet
        open={editingDay !== null}
        onClose={() => setEditingDay(null)}
        title={editingDay ? `بازه‌های زمانی ${DAY_LABELS_FA[editingDay]}` : ''}
        subtitle="زمان‌های آزاد این روز و سطح انرژی هر بازه را تنظیم کنید"
      >
        <form onSubmit={handleSaveDayAvailability} className="space-y-4">
          {windowDrafts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              این روز فعلاً بدون ظرفیت آزاد است. برای افزودن زمان روی دکمه زیر بزنید.
            </p>
          ) : (
            <div className="space-y-3">
              {windowDrafts.map((draft, idx) => {
                const { startMinute, endMinute } = resolveDraftMinutes(draft);
                const invalid = endMinute <= startMinute || endMinute > 1680;
                return (
                  <div
                    key={draft.id}
                    className={`rounded-2xl border p-3.5 space-y-3 ${
                      invalid
                        ? 'border-rose-500/40 bg-rose-500/5'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        بازه {toPersianDigits(idx + 1)} ·{' '}
                        {invalid ? 'نامعتبر' : formatTimeRange(startMinute, endMinute)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeDraftWindow(draft.id)}
                        aria-label="حذف بازه"
                        className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          شروع
                        </label>
                        <input
                          type="time"
                          dir="ltr"
                          value={draft.startHhmm}
                          onChange={(e) =>
                            updateDraftWindow(draft.id, {
                              startHhmm: e.target.value,
                              endCrossesMidnight: false
                            })
                          }
                          className={`${inputClass} dark:[color-scheme:dark]`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          پایان
                        </label>
                        <input
                          type="time"
                          dir="ltr"
                          value={draft.endHhmm}
                          onChange={(e) =>
                            updateDraftWindow(draft.id, {
                              endHhmm: e.target.value,
                              endCrossesMidnight: false
                            })
                          }
                          className={`${inputClass} dark:[color-scheme:dark]`}
                        />
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-h-9">
                      <input
                        type="checkbox"
                        checked={draft.postMidnight}
                        onChange={(e) =>
                          updateDraftWindow(draft.id, {
                            postMidnight: e.target.checked,
                            endCrossesMidnight: false
                          })
                        }
                        className="h-4 w-4 accent-indigo-600"
                      />
                      <span>بعد از نیمه‌شب (بامداد همین روز)</span>
                    </label>

                    <div>
                      <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                        سطح انرژی این بازه
                      </span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {ENERGY_OPTIONS.map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => updateDraftWindow(draft.id, { energy: lvl })}
                            className={`min-h-10 rounded-xl border px-1.5 text-[11px] font-bold transition-colors ${
                              draft.energy === lvl
                                ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {ENERGY_LABELS_FA[lvl]}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        برچسب (اختیاری)
                      </label>
                      <input
                        type="text"
                        value={draft.label}
                        onChange={(e) => updateDraftWindow(draft.id, { label: e.target.value })}
                        placeholder="مثلاً: صبح پرانرژی، بعد از کار..."
                        className={inputClass}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={addDraftWindow}
            className="w-full min-h-11 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 hover:bg-indigo-500/5 text-xs font-bold text-indigo-600 dark:text-indigo-300 inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            <span>افزودن بازه زمانی</span>
          </button>

          {windowError && (
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{windowError}</p>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingDay(null)}
              className="flex-1 min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="flex-1 min-h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-sm"
            >
              ذخیره و بازچینی
            </button>
          </div>
        </form>
      </BottomSheet>
    </div>
  );
};
