import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Cloud,
  Moon,
  Settings,
  Sun,
  Target
} from 'lucide-react';
import { usePlanner } from './store/PlannerContext';
import { TodayView } from './components/TodayView';
import { CheckInView } from './components/CheckInView';
import { GoalsView } from './components/GoalsView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { toPersianDigits } from './utils/date';

type TabKey = 'today' | 'checkin' | 'goals' | 'reports' | 'settings';

interface NavTab {
  key: TabKey;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const NAV_TABS: NavTab[] = [
  { key: 'today', label: 'برنامه', icon: CalendarClock },
  { key: 'checkin', label: 'گزارش شب', icon: CheckCircle2 },
  { key: 'goals', label: 'اهداف', icon: Target },
  { key: 'reports', label: 'تحلیل', icon: BarChart3 },
  { key: 'settings', label: 'تنظیمات', icon: Settings }
];

export const App: React.FC = () => {
  const { state, isLoading, today, syncStatus, toastMessage, updateSettings } = usePlanner();
  const [activeTab, setActiveTab] = useState<TabKey>('today');
  const [checkInDate, setCheckInDate] = useState<string>(today);

  const pendingCarryoversCount = useMemo(
    () => state.carryoverItems.filter((c) => c.status === 'pending').length,
    [state.carryoverItems]
  );

  const handleGoToCheckIn = (date: string) => {
    setCheckInDate(date);
    setActiveTab('checkin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSwitchTab = (tab: TabKey) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (isLoading) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100">
        <div className="h-10 w-10 rounded-2xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center animate-pulse">
          <CalendarClock className="h-5 w-5 text-indigo-500" />
        </div>
        <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
          در حال بارگذاری زمان‌یار...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* Compact Sticky Mobile App Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-500 text-white shadow-sm shadow-indigo-500/30">
              <CalendarClock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight">
                زمان‌یار
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                برنامه‌ریز دترمینیستیک زندگی
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {syncStatus !== 'idle' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-300 animate-pulse">
                <Cloud className="h-3.5 w-3.5" />
                <span>{syncStatus === 'pushing' ? 'همگام‌سازی...' : 'دریافت...'}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                updateSettings({
                  theme: state.settings.theme === 'dark' ? 'light' : 'dark'
                })
              }
              aria-label="تغییر تم"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              {state.settings.theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-lg px-4 pt-4 pb-28">
        {activeTab === 'today' && <TodayView onGoToCheckIn={handleGoToCheckIn} />}
        {activeTab === 'checkin' && <CheckInView initialDate={checkInDate} />}
        {activeTab === 'goals' && <GoalsView />}
        {activeTab === 'reports' && <ReportsView />}
        {activeTab === 'settings' && <SettingsView />}
      </main>

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 w-[calc(100%-2rem)] max-w-md pointer-events-none"
        >
          <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/95 dark:bg-slate-800/95 px-4 py-3 text-center text-xs font-medium text-white shadow-xl backdrop-blur-md">
            {toastMessage}
          </div>
        </div>
      )}

      {/* Fixed Mobile Bottom Navigation */}
      <nav
        aria-label="ناوبری اصلی"
        className="fixed bottom-0 inset-x-0 z-40 border-t border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md pb-safe"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 px-2 pt-1.5">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            const showBadge = tab.key === 'checkin' && pendingCarryoversCount > 0;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleSwitchTab(tab.key)}
                className={`relative flex flex-col items-center justify-center gap-1 rounded-xl py-2 min-h-13 transition-colors ${
                  active
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <span
                  className={`relative flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-indigo-500/15' : ''
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  {showBadge && (
                    <span className="absolute -top-1 -left-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-slate-950">
                      {toPersianDigits(pendingCarryoversCount)}
                    </span>
                  )}
                </span>
                <span className={`text-[11px] leading-none ${active ? 'font-bold' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};

export default App;
