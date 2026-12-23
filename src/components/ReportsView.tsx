import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CalendarRange,
  CheckCircle2,
  Clock,
  Layers,
  Target,
  TrendingUp
} from 'lucide-react';
import {
  computeAnalyticsReport,
  type ItemReportFlag,
  type ItemReportRow
} from '../engine/analytics';
import { usePlanner } from '../store/PlannerContext';
import {
  addDays,
  formatDisplayDate,
  formatDurationCompact,
  formatDurationFa,
  getMonthRange,
  getWeekEndFri,
  getWeekStartSat,
  toPersianDigits
} from '../utils/date';

type RangePreset = 'last7' | 'thisWeek' | 'last30' | 'thisMonth' | 'custom';
type ItemFilter = 'all' | ItemReportFlag;

const ITEM_FLAG_META: Record<ItemReportFlag, { label: string; className: string }> = {
  over_invested: {
    label: 'مازاد وقت',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
  },
  on_track: {
    label: 'در مسیر درست',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
  },
  under_target: {
    label: 'کمتر از هدف',
    className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25'
  },
  neglected: {
    label: 'رهاشده',
    className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
  },
  optional: {
    label: 'اختیاری',
    className: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/25'
  }
};

export const ReportsView: React.FC = () => {
  const { state, today } = usePlanner();
  const calendar = state.settings.calendarDisplay;

  const [preset, setPreset] = useState<RangePreset>('thisWeek');
  const [customFrom, setCustomFrom] = useState(() => addDays(today, -13));
  const [customTo, setCustomTo] = useState(() => today);
  const [selectedChartDate, setSelectedChartDate] = useState<string | null>(null);
  const [itemFilter, setItemFilter] = useState<ItemFilter>('all');

  const { fromDate, toDate } = useMemo(() => {
    switch (preset) {
      case 'last7':
        return { fromDate: addDays(today, -6), toDate: today };
      case 'thisWeek':
        return { fromDate: getWeekStartSat(today), toDate: getWeekEndFri(today) };
      case 'last30':
        return { fromDate: addDays(today, -29), toDate: today };
      case 'thisMonth': {
        const range = getMonthRange(today);
        return { fromDate: range.start, toDate: range.end };
      }
      case 'custom':
        return { fromDate: customFrom, toDate: customTo };
    }
  }, [customFrom, customTo, preset, today]);

  const invalidCustomRange = preset === 'custom' && fromDate > toDate;

  const report = useMemo(
    () => computeAnalyticsReport(state, fromDate, toDate),
    [state, fromDate, toDate]
  );

  const activeChartPoint = useMemo(() => {
    if (report.dailySeries.length === 0) return null;
    if (selectedChartDate) {
      const found = report.dailySeries.find((d) => d.date === selectedChartDate);
      if (found) return found;
    }
    const todayPoint = report.dailySeries.find((d) => d.date === today);
    if (todayPoint && (todayPoint.actualMinutes > 0 || todayPoint.plannedMinutes > 0)) {
      return todayPoint;
    }
    for (let i = report.dailySeries.length - 1; i >= 0; i--) {
      const pt = report.dailySeries[i];
      if (pt.actualMinutes > 0 || pt.plannedMinutes > 0) return pt;
    }
    return report.dailySeries[report.dailySeries.length - 1];
  }, [report.dailySeries, selectedChartDate, today]);

  const chartStats = useMemo(() => {
    let maxVal = 60;
    for (const pt of report.dailySeries) {
      if (pt.plannedMinutes > maxVal) maxVal = pt.plannedMinutes;
      if (pt.actualMinutes > maxVal) maxVal = pt.actualMinutes;
    }
    // Round up cleanly to nearest 60 mins
    const niceMax = Math.ceil(maxVal / 60) * 60;
    return { niceMax };
  }, [report.dailySeries]);

  const filteredItemRows = useMemo<ItemReportRow[]>(() => {
    if (itemFilter === 'all') return report.itemRows;
    return report.itemRows.filter((row) => row.statusFlag === itemFilter);
  }, [itemFilter, report.itemRows]);

  const categoryMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  // Chart layout calculations
  const chartHeight = 168;
  const chartTopPad = 14;
  const chartBottomPad = 28;
  const chartPlotHeight = chartHeight - chartTopPad - chartBottomPad;
  const yAxisWidth = 40;
  const dayCount = report.dailySeries.length;
  const slotWidth = dayCount <= 7 ? 48 : dayCount <= 14 ? 32 : 24;
  const chartSvgWidth = Math.max(320, yAxisWidth + dayCount * slotWidth + 12);

  return (
    <div className="space-y-4 pb-6">
      {/* Range Selector */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <CalendarRange className="h-4 w-4 text-indigo-500" />
            <span>بازه گزارش</span>
          </div>
          {!invalidCustomRange && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatDisplayDate(fromDate, calendar, { compact: true })} تا{' '}
              {formatDisplayDate(toDate, calendar, { compact: true })} (
              {toPersianDigits(report.rangeDays)} روز)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              { id: 'last7', label: '۷ روز اخیر' },
              { id: 'thisWeek', label: 'این هفته' },
              { id: 'last30', label: '۳۰ روز اخیر' },
              { id: 'thisMonth', label: 'این ماه' },
              { id: 'custom', label: 'بازه دلخواه' }
            ] as const
          ).map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPreset(item.id)}
                className={`min-h-11 shrink-0 rounded-xl border px-3.5 text-xs font-bold transition-all ${
                  active
                    ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {preset === 'custom' && (
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div>
              <label
                htmlFor="rep-from"
                className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
              >
                از تاریخ
              </label>
              <input
                id="rep-from"
                type="date"
                dir="ltr"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="w-full min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
            <div>
              <label
                htmlFor="rep-to"
                className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
              >
                تا تاریخ
              </label>
              <input
                id="rep-to"
                type="date"
                dir="ltr"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="w-full min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
          </div>
        )}

        {invalidCustomRange && (
          <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            تاریخ شروع نباید بعد از تاریخ پایان باشد.
          </p>
        )}
      </section>

      {/* 1. KPI Grid (2x2) */}
      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <Clock className="h-3.5 w-3.5 text-indigo-500" />
            <span>زمان واقعی ثبت‌شده</span>
          </div>
          <p className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
            {formatDurationFa(report.totalActualMinutes)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            در {toPersianDigits(report.rangeDays)} روز
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
            <span>پایبندی به برنامه</span>
          </div>
          <p className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
            {toPersianDigits(report.adherencePercent)}٪
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            برنامه‌ریزی‌شده: {formatDurationCompact(report.totalPlannedMinutes)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <Activity className="h-3.5 w-3.5 text-violet-500" />
            <span>تداوم کارها</span>
          </div>
          <p className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
            {toPersianDigits(report.continuityPercent)}٪
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            نسبت کارهای فعال غیررهاشده
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="h-3.5 w-3.5 text-teal-500" />
            <span>ددلاین‌های تکمیل‌شده</span>
          </div>
          <p className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
            {toPersianDigits(report.completedDeadlinesCount)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            تکمیل‌شده در این بازه
          </p>
        </div>
      </section>

      {/* 2. Over-invested Alert Card */}
      <section
        className={`rounded-2xl border p-4 space-y-3 ${
          report.overInvestedItems.length > 0
            ? 'border-amber-500/30 bg-amber-500/5 dark:bg-amber-500/10'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`h-4 w-4 ${
                report.overInvestedItems.length > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-500'
              }`}
            />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              بیش‌ازحد وقت گذاشتی
            </h3>
          </div>
          {report.overInvestedItems.length > 0 && (
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-200">
              {toPersianDigits(report.overInvestedItems.length)} مورد
            </span>
          )}
        </div>

        {report.overInvestedItems.length === 0 ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-300">
            تعادل زمانی عالی است؛ هیچ موردی بیش‌ازحد از هدف خود جلو نزده است.
          </p>
        ) : (
          <div className="space-y-2">
            {report.overInvestedItems.map((row) => (
              <div
                key={row.trackItemId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-white/80 dark:bg-slate-900/70 px-3 py-2.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: row.color }}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {row.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      واقعی: {formatDurationCompact(row.actualMinutes)} / هدف متناسب:{' '}
                      {formatDurationCompact(row.proRatedTargetMinutes)}
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-200 shrink-0">
                  +{toPersianDigits(row.varianceMinutes)} دقیقه مازاد
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Neglected Alert Card */}
      <section
        className={`rounded-2xl border p-4 space-y-3 ${
          report.neglectedItems.length > 0
            ? 'border-rose-500/30 bg-rose-500/5 dark:bg-rose-500/10'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle
              className={`h-4 w-4 ${
                report.neglectedItems.length > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-500'
              }`}
            />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              کارهای رهاشده یا عقب‌افتاده
            </h3>
          </div>
          {report.neglectedItems.length > 0 && (
            <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-bold text-rose-800 dark:text-rose-200">
              {toPersianDigits(report.neglectedItems.length)} مورد
            </span>
          )}
        </div>

        {report.neglectedItems.length === 0 ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-300">
            همه کارهای پیوسته اصلی فعال هستند و تداوم خوبی دارند.
          </p>
        ) : (
          <div className="space-y-2">
            {report.neglectedItems.map((row) => (
              <div
                key={row.trackItemId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/20 bg-white/80 dark:bg-slate-900/70 px-3 py-2.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: row.color }}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {row.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      واقعی: {formatDurationCompact(row.actualMinutes)} / هدف:{' '}
                      {formatDurationCompact(row.proRatedTargetMinutes)} (
                      {toPersianDigits(row.completionPercent)}٪)
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-rose-500/15 border border-rose-500/25 px-2.5 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-200 shrink-0">
                  {row.daysSinceLastLog !== null
                    ? `${toPersianDigits(row.daysSinceLastLog)} روز بدون فعالیت`
                    : 'هنوز ثبت نشده'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Daily Trend SVG Bar Chart */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-indigo-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              نمودار روند روزانه
            </h3>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-300 dark:bg-slate-700" />
              برنامه
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-indigo-500" />
              واقعی
            </span>
          </div>
        </div>

        {/* Selected Day Detail Pill */}
        {activeChartPoint && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-3 py-2 text-xs">
            <span className="font-bold text-slate-800 dark:text-slate-200">
              {formatDisplayDate(activeChartPoint.date, calendar, {
                includeWeekday: true,
                compact: true
              })}
            </span>
            <div className="flex items-center gap-3">
              <span className="text-slate-500 dark:text-slate-400">
                برنامه:{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {formatDurationCompact(activeChartPoint.plannedMinutes)}
                </strong>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                واقعی:{' '}
                <strong
                  className={
                    activeChartPoint.actualMinutes >= activeChartPoint.plannedMinutes &&
                    activeChartPoint.plannedMinutes > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-indigo-600 dark:text-indigo-400'
                  }
                >
                  {formatDurationCompact(activeChartPoint.actualMinutes)}
                </strong>
              </span>
            </div>
          </div>
        )}

        {report.dailySeries.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            داده‌ای برای نمایش نمودار در این بازه وجود ندارد.
          </p>
        ) : (
          <div className="overflow-x-auto no-scrollbar" dir="ltr">
            <svg
              viewBox={`0 0 ${chartSvgWidth} ${chartHeight}`}
              className="block w-full h-auto"
              style={{ minWidth: dayCount > 10 ? `${chartSvgWidth}px` : '100%' }}
              role="img"
              aria-label="نمودار روند روزانه زمان برنامه‌ریزی‌شده و واقعی"
            >
              {/* Horizontal Gridlines */}
              {[0, 0.5, 1].map((ratio) => {
                const y = chartTopPad + chartPlotHeight * (1 - ratio);
                const val = Math.round(chartStats.niceMax * ratio);
                return (
                  <g key={ratio}>
                    <line
                      x1={yAxisWidth}
                      x2={chartSvgWidth - 6}
                      y1={y}
                      y2={y}
                      className="stroke-slate-200 dark:stroke-slate-800"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      strokeWidth={1}
                    />
                    <text
                      x={yAxisWidth - 6}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-400 dark:fill-slate-500 text-[10px]"
                    >
                      {val === 0 ? '۰' : formatDurationCompact(val)}
                    </text>
                  </g>
                );
              })}

              {/* Bars */}
              {report.dailySeries.map((pt, idx) => {
                const centerX = yAxisWidth + idx * slotWidth + slotWidth / 2;
                const plannedH =
                  chartStats.niceMax > 0
                    ? Math.round((pt.plannedMinutes / chartStats.niceMax) * chartPlotHeight)
                    : 0;
                const actualH =
                  chartStats.niceMax > 0
                    ? Math.round((pt.actualMinutes / chartStats.niceMax) * chartPlotHeight)
                    : 0;

                const isSelected = activeChartPoint?.date === pt.date;
                const plannedW = Math.min(20, slotWidth * 0.58);
                const actualW = Math.min(13, slotWidth * 0.38);
                const metGoal = pt.plannedMinutes > 0 && pt.actualMinutes >= pt.plannedMinutes;

                const labelStep = dayCount <= 10 ? 1 : dayCount <= 18 ? 2 : 5;
                const showTick = idx % labelStep === 0 || idx === dayCount - 1 || isSelected;
                const shortDay =
                  formatDisplayDate(pt.date, calendar, { compact: true }).split(' ')[0] ||
                  toPersianDigits(pt.date.slice(8, 10));

                return (
                  <g
                    key={pt.date}
                    role="button"
                    tabIndex={0}
                    aria-label={`${pt.date} برنامه ${pt.plannedMinutes} واقعی ${pt.actualMinutes}`}
                    onClick={() => setSelectedChartDate(pt.date)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedChartDate(pt.date);
                      }
                    }}
                    className="cursor-pointer outline-none"
                  >
                    {/* Active background highlight */}
                    {isSelected && (
                      <rect
                        x={centerX - slotWidth / 2 + 1}
                        y={chartTopPad - 4}
                        width={slotWidth - 2}
                        height={chartPlotHeight + 8}
                        rx={8}
                        className="fill-indigo-500/10 dark:fill-indigo-400/15"
                      />
                    )}

                    {/* Planned bar (behind) */}
                    {plannedH > 0 && (
                      <rect
                        x={centerX - plannedW / 2}
                        y={chartTopPad + chartPlotHeight - plannedH}
                        width={plannedW}
                        height={plannedH}
                        rx={4}
                        className="fill-slate-300 dark:fill-slate-700 transition-all"
                      />
                    )}

                    {/* Actual bar (front) */}
                    {actualH > 0 && (
                      <rect
                        x={centerX - actualW / 2}
                        y={chartTopPad + chartPlotHeight - actualH}
                        width={actualW}
                        height={actualH}
                        rx={3}
                        className={
                          metGoal
                            ? 'fill-emerald-500 transition-all'
                            : 'fill-indigo-500 transition-all'
                        }
                      />
                    )}

                    {/* Tick label */}
                    {showTick && (
                      <text
                        x={centerX}
                        y={chartHeight - 8}
                        textAnchor="middle"
                        className={`text-[10px] ${
                          isSelected
                            ? 'fill-indigo-600 dark:fill-indigo-300 font-bold'
                            : 'fill-slate-500 dark:fill-slate-400'
                        }`}
                      >
                        {shortDay}
                      </text>
                    )}

                    {/* Generous tap target */}
                    <rect
                      x={centerX - slotWidth / 2}
                      y={0}
                      width={slotWidth}
                      height={chartHeight}
                      fill="transparent"
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* 5. Category Budget Compliance */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-indigo-500" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            عملکرد دسته‌بندی‌ها و کف بودجه
          </h3>
        </div>

        {report.categoryRows.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            دسته‌بندی فعالی برای نمایش وجود ندارد.
          </p>
        ) : (
          <div className="space-y-3.5">
            {report.categoryRows.map((cat) => {
              const barWidth = Math.min(100, Math.max(0, cat.actualSharePercent));
              const floorPos = Math.min(99, Math.max(0, cat.minFloorPercent));

              return (
                <div key={cat.categoryId} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-3 w-3 rounded-sm shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {cat.name}
                      </span>
                      {cat.isOptional && (
                        <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                          اختیاری
                        </span>
                      )}
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                        cat.meetsFloor
                          ? 'border-emerald-500/25 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {cat.meetsFloor ? 'کف بودجه تامین شد' : 'کمتر از کف بودجه'}
                    </span>
                  </div>

                  {/* Bar with vertical floor marker */}
                  <div className="relative h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-visible">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${barWidth}%`, backgroundColor: cat.color }}
                    />
                    {cat.minFloorPercent > 0 && (
                      <div
                        style={{ right: `${floorPos}%` }}
                        title={`کف بودجه: ${toPersianDigits(cat.minFloorPercent)}٪`}
                        className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-slate-900 dark:bg-white rounded-full shadow-xs"
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      واقعی:{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {formatDurationCompact(cat.actualMinutes)}
                      </strong>{' '}
                      ({toPersianDigits(cat.actualSharePercent)}٪)
                    </span>
                    <span>
                      کف بودجه: {toPersianDigits(cat.minFloorPercent)}٪ ·{' '}
                      {formatDurationCompact(cat.minFloorMinutes)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 6. Item Breakdown */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            جزئیات تک‌تک آیتم‌ها
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {toPersianDigits(filteredItemRows.length)} مورد
          </span>
        </div>

        {/* Status Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              { id: 'all', label: 'همه' },
              { id: 'over_invested', label: 'مازاد وقت' },
              { id: 'on_track', label: 'در مسیر' },
              { id: 'under_target', label: 'کمتر از هدف' },
              { id: 'neglected', label: 'رهاشده' },
              { id: 'optional', label: 'اختیاری' }
            ] as const
          ).map((chip) => {
            const active = itemFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setItemFilter(chip.id)}
                className={`min-h-9 shrink-0 rounded-lg border px-2.5 text-[11px] font-bold transition-colors ${
                  active
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {filteredItemRows.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
            آیتمی با این فیلتر پیدا نشد.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredItemRows.map((row) => {
              const badge = ITEM_FLAG_META[row.statusFlag];
              return (
                <div key={row.trackItemId} className="py-3 first:pt-1 last:pb-0 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span
                        className="mt-1 h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: row.color }}
                      />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {row.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.categoryName} · {toPersianDigits(row.sessionsCount)} جلسه
                        </p>
                      </div>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold shrink-0 ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, row.completionPercent)}%`,
                          backgroundColor: row.color
                        }}
                      />
                    </div>
                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 shrink-0">
                      {formatDurationCompact(row.actualMinutes)} /{' '}
                      {formatDurationCompact(row.proRatedTargetMinutes)} (
                      {toPersianDigits(row.completionPercent)}٪)
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 7. Completed Deadlines in Range */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              ددلاین‌های تکمیل‌شده
            </h3>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {toPersianDigits(report.completedDeadlines.length)} مورد
          </span>
        </div>

        {report.completedDeadlines.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            در این بازه ددلاین تکمیل‌شده‌ای ثبت نشده است.
          </p>
        ) : (
          <div className="space-y-2">
            {report.completedDeadlines.map((dl) => {
              const cat = dl.categoryId ? categoryMap.get(dl.categoryId) : undefined;
              return (
                <div
                  key={dl.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3 py-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {cat && (
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                      )}
                      <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {dl.title}
                      </p>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      تخمین: {formatDurationCompact(dl.estimatedMinutes)} · ثبت‌شده:{' '}
                      {formatDurationCompact(dl.completedMinutes)} · موعد:{' '}
                      {formatDisplayDate(dl.dueDate, calendar, { compact: true })}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold shrink-0 ${
                      dl.onTime
                        ? 'border-emerald-500/25 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/25 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {dl.onTime ? 'به‌موقع' : 'با تاخیر'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
