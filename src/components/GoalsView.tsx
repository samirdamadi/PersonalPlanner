import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Layers,
  Link2,
  Pause,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Target,
  Trash2
} from 'lucide-react';
import type {
  BudgetMode,
  CadenceType,
  Category,
  DayOfWeek,
  DeadlineStatus,
  DeadlineTask,
  EnergyLevel,
  FixedSlot,
  TrackItem
} from '../types/domain';
import { usePlanner } from '../store/PlannerContext';
import { BottomSheet, EnergyBadge, minuteToTimeInput, timeInputToMinute } from './ui';
import {
  DAY_LABELS_FA,
  DAY_ORDER,
  DAY_SHORT_FA,
  ENERGY_LABELS_FA,
  addDays,
  diffDays,
  formatDisplayDate,
  formatDurationCompact,
  formatDurationFa,
  formatTimeRange,
  toPersianDigits
} from '../utils/date';

const COLOR_SWATCHES = [
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#ef4444',
  '#8b5cf6',
  '#14b8a6'
] as const;

const ENERGY_OPTIONS: EnergyLevel[] = ['light', 'medium', 'deep'];

const CADENCE_LABELS: Record<CadenceType, string> = {
  flexible: 'منعطف',
  times_per_week: 'چند بار در هفته',
  weekends_only: 'فقط آخرهفته',
  specific_days: 'روزهای مشخص',
  fixed_slots: 'اسلات ثابت'
};

interface FixedSlotDraft {
  day: DayOfWeek;
  startHhmm: string;
  postMidnight: boolean;
  durationMinutes: number;
}

interface CategoryFormState {
  id: string | null;
  name: string;
  color: string;
  minBudgetMode: BudgetMode;
  minBudgetValue: number;
  isOptional: boolean;
}

interface TrackFormState {
  id: string | null;
  name: string;
  categoryId: string;
  targetScope: 'weekly' | 'monthly';
  targetHours: number;
  targetMinutes: number;
  energyRequired: EnergyLevel;
  minSessionMinutes: number;
  maxSessionMinutes: number;
  cadenceType: CadenceType;
  timesPerWeek: number;
  allowedDays: DayOfWeek[];
  fixedSlots: FixedSlotDraft[];
  preferSpread: boolean;
  isOptionalFiller: boolean;
  notes: string;
}

interface DeadlineFormState {
  id: string | null;
  title: string;
  dueDate: string;
  estimatedHours: number;
  estimatedMinutes: number;
  priority: 1 | 2 | 3;
  energyRequired: EnergyLevel;
  minSessionMinutes: number;
  maxSessionMinutes: number;
  categoryId: string;
  trackItemId: string;
  notes: string;
}

function getCadenceSummary(item: TrackItem): string {
  const { cadence } = item;
  switch (cadence.type) {
    case 'flexible':
      return 'منعطف';
    case 'times_per_week':
      return `${toPersianDigits(cadence.timesPerWeek ?? 2)} بار/هفته`;
    case 'weekends_only':
      return 'فقط آخرهفته';
    case 'specific_days': {
      const days = cadence.allowedDays ?? [];
      if (days.length === 0) return 'روزهای مشخص';
      return days.map((d) => DAY_SHORT_FA[d]).join('، ');
    }
    case 'fixed_slots': {
      const count = cadence.fixedSlots?.length ?? 0;
      return count > 0 ? `ثابت (${toPersianDigits(count)})` : 'ثابت';
    }
  }
}

function getPriorityMeta(priority: 1 | 2 | 3): { label: string; className: string } {
  if (priority === 1) {
    return {
      label: 'فوری',
      className: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/25'
    };
  }
  if (priority === 2) {
    return {
      label: 'بالا',
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25'
    };
  }
  return {
    label: 'عادی',
    className: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/25'
  };
}

function getDaysLeftBadge(
  dueDate: string,
  today: string,
  status: DeadlineStatus
): { label: string; className: string } {
  if (status === 'completed') {
    return {
      label: 'تکمیل‌شده',
      className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
    };
  }
  if (status === 'dropped') {
    return {
      label: 'رهاشده',
      className: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/25'
    };
  }
  const days = diffDays(today, dueDate);
  if (days < 0) {
    return {
      label: `گذشته از ددلاین (${toPersianDigits(Math.abs(days))} روز)`,
      className: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30'
    };
  }
  if (days === 0) {
    return {
      label: 'امروز',
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
    };
  }
  if (days === 1) {
    return {
      label: 'فردا',
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25'
    };
  }
  return {
    label: `${toPersianDigits(days)} روز مانده`,
    className: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/25'
  };
}

function minutesToHoursAndMinutes(total: number): { hours: number; minutes: number } {
  const safe = Math.max(0, Math.round(total));
  return { hours: Math.floor(safe / 60), minutes: safe % 60 };
}

export const GoalsView: React.FC = () => {
  const {
    state,
    today,
    addCategory,
    updateCategory,
    deleteCategory,
    moveCategoryPriority,
    addTrackItem,
    updateTrackItem,
    deleteTrackItem,
    moveTrackItemPriority,
    addDeadlineTask,
    updateDeadlineTask,
    deleteDeadlineTask,
    completeDeadlineTask
  } = usePlanner();

  const [activeTab, setActiveTab] = useState<'tracks' | 'deadlines'>('tracks');
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineStatus>('active');

  // Inline delete confirm tracking
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Category sheet
  const [catSheetOpen, setCatSheetOpen] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);
  const [catForm, setCatForm] = useState<CategoryFormState>({
    id: null,
    name: '',
    color: COLOR_SWATCHES[0],
    minBudgetMode: 'percent',
    minBudgetValue: 15,
    isOptional: false
  });

  // TrackItem sheet
  const [trackSheetOpen, setTrackSheetOpen] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [trackForm, setTrackForm] = useState<TrackFormState>({
    id: null,
    name: '',
    categoryId: '',
    targetScope: 'weekly',
    targetHours: 3,
    targetMinutes: 0,
    energyRequired: 'medium',
    minSessionMinutes: 30,
    maxSessionMinutes: 90,
    cadenceType: 'flexible',
    timesPerWeek: 3,
    allowedDays: ['sat', 'mon', 'wed'],
    fixedSlots: [],
    preferSpread: true,
    isOptionalFiller: false,
    notes: ''
  });

  // Deadline sheet
  const [deadlineSheetOpen, setDeadlineSheetOpen] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string | null>(null);
  const [deadlineForm, setDeadlineForm] = useState<DeadlineFormState>({
    id: null,
    title: '',
    dueDate: addDays(today, 5),
    estimatedHours: 2,
    estimatedMinutes: 0,
    priority: 2,
    energyRequired: 'deep',
    minSessionMinutes: 30,
    maxSessionMinutes: 90,
    categoryId: '',
    trackItemId: '',
    notes: ''
  });

  const sortedCategories = useMemo(
    () =>
      state.categories
        .filter((c) => !c.archived)
        .slice()
        .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id)),
    [state.categories]
  );

  const categoryMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  const trackMap = useMemo(
    () => new Map(state.trackItems.map((t) => [t.id, t])),
    [state.trackItems]
  );

  const totalWeeklyFreeMinutes = useMemo(() => {
    let sum = 0;
    for (const day of DAY_ORDER) {
      for (const win of state.weeklyAvailability[day] ?? []) {
        sum += Math.max(0, win.endMinute - win.startMinute);
      }
    }
    return sum;
  }, [state.weeklyAvailability]);

  const budgetOverview = useMemo(() => {
    let percentFloorSum = 0;
    let minuteFloorSum = 0;

    const segments = sortedCategories.map((cat) => {
      let approxMinutes = 0;
      let percentShare = 0;
      if (cat.minBudgetMode === 'percent') {
        percentFloorSum += cat.minBudgetValue;
        percentShare = cat.minBudgetValue;
        approxMinutes = Math.round((totalWeeklyFreeMinutes * cat.minBudgetValue) / 100);
      } else {
        minuteFloorSum += cat.minBudgetValue;
        approxMinutes = cat.minBudgetValue;
        percentShare =
          totalWeeklyFreeMinutes > 0
            ? Math.round((cat.minBudgetValue / totalWeeklyFreeMinutes) * 1000) / 10
            : 0;
      }
      return {
        id: cat.id,
        name: cat.name,
        color: cat.color,
        approxMinutes,
        percentShare
      };
    });

    const combinedMinutes =
      Math.round((percentFloorSum / 100) * totalWeeklyFreeMinutes) + minuteFloorSum;
    const isPercentOverflow = percentFloorSum > 100;
    const isMinuteOverflow = minuteFloorSum > totalWeeklyFreeMinutes;
    const isCombinedOverflow = combinedMinutes > totalWeeklyFreeMinutes && totalWeeklyFreeMinutes > 0;

    return {
      percentFloorSum,
      minuteFloorSum,
      combinedMinutes,
      isPercentOverflow,
      isMinuteOverflow,
      isCombinedOverflow,
      hasWarning: isPercentOverflow || isMinuteOverflow || isCombinedOverflow,
      segments
    };
  }, [sortedCategories, totalWeeklyFreeMinutes]);

  const deadlineCounts = useMemo(() => {
    const counts: Record<DeadlineStatus, number> = {
      active: 0,
      completed: 0,
      dropped: 0
    };
    for (const task of state.deadlineTasks) {
      counts[task.status] += 1;
    }
    return counts;
  }, [state.deadlineTasks]);

  const filteredDeadlines = useMemo(() => {
    return state.deadlineTasks
      .filter((t) => t.status === deadlineFilter)
      .slice()
      .sort((a, b) => {
        if (deadlineFilter === 'active') {
          if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
          if (a.priority !== b.priority) return a.priority - b.priority;
          return a.id.localeCompare(b.id);
        }
        if (deadlineFilter === 'completed') {
          return (b.completedAt ?? b.dueDate).localeCompare(a.completedAt ?? a.dueDate);
        }
        return b.dueDate.localeCompare(a.dueDate);
      });
  }, [deadlineFilter, state.deadlineTasks]);

  // --- Category Form Handlers ---
  const openNewCategorySheet = () => {
    setCatError(null);
    setCatForm({
      id: null,
      name: '',
      color: COLOR_SWATCHES[sortedCategories.length % COLOR_SWATCHES.length],
      minBudgetMode: 'percent',
      minBudgetValue: 10,
      isOptional: false
    });
    setCatSheetOpen(true);
  };

  const openEditCategorySheet = (cat: Category) => {
    setCatError(null);
    setCatForm({
      id: cat.id,
      name: cat.name,
      color: cat.color,
      minBudgetMode: cat.minBudgetMode,
      minBudgetValue: cat.minBudgetValue,
      isOptional: cat.isOptional
    });
    setCatSheetOpen(true);
  };

  const handleSaveCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = catForm.name.trim();
    if (!trimmed) {
      setCatError('نام دسته‌بندی نمی‌تواند خالی باشد.');
      return;
    }
    const val = Math.max(0, Math.round(Number(catForm.minBudgetValue) || 0));
    const clamped = catForm.minBudgetMode === 'percent' ? Math.min(100, val) : val;

    if (catForm.id) {
      updateCategory(catForm.id, {
        name: trimmed,
        color: catForm.color,
        minBudgetMode: catForm.minBudgetMode,
        minBudgetValue: clamped,
        isOptional: catForm.isOptional
      });
    } else {
      addCategory({
        name: trimmed,
        color: catForm.color,
        minBudgetMode: catForm.minBudgetMode,
        minBudgetValue: clamped,
        isOptional: catForm.isOptional
      });
    }
    setCatSheetOpen(false);
  };

  // --- TrackItem Form Handlers ---
  const openNewTrackSheet = (categoryId: string) => {
    setTrackError(null);
    setTrackForm({
      id: null,
      name: '',
      categoryId,
      targetScope: 'weekly',
      targetHours: 2,
      targetMinutes: 0,
      energyRequired: 'medium',
      minSessionMinutes: 30,
      maxSessionMinutes: 90,
      cadenceType: 'flexible',
      timesPerWeek: 3,
      allowedDays: ['sat', 'mon', 'wed'],
      fixedSlots: [],
      preferSpread: true,
      isOptionalFiller: false,
      notes: ''
    });
    setTrackSheetOpen(true);
  };

  const openEditTrackSheet = (item: TrackItem) => {
    setTrackError(null);
    const hm = minutesToHoursAndMinutes(item.targetMinutes);
    const slotsDraft: FixedSlotDraft[] = (item.cadence.fixedSlots ?? []).map((slot) => {
      const parsed = minuteToTimeInput(slot.startMinute);
      return {
        day: slot.day,
        startHhmm: parsed.hhmm,
        postMidnight: parsed.postMidnight,
        durationMinutes: slot.durationMinutes
      };
    });

    setTrackForm({
      id: item.id,
      name: item.name,
      categoryId: item.categoryId,
      targetScope: item.targetScope,
      targetHours: hm.hours,
      targetMinutes: hm.minutes,
      energyRequired: item.energyRequired,
      minSessionMinutes: item.minSessionMinutes,
      maxSessionMinutes: item.maxSessionMinutes,
      cadenceType: item.cadence.type,
      timesPerWeek: item.cadence.timesPerWeek ?? 3,
      allowedDays: item.cadence.allowedDays ? [...item.cadence.allowedDays] : ['sat', 'mon', 'wed'],
      fixedSlots: slotsDraft,
      preferSpread: item.cadence.preferSpread,
      isOptionalFiller: Boolean(item.isOptionalFiller),
      notes: item.notes ?? ''
    });
    setTrackSheetOpen(true);
  };

  const toggleAllowedDay = (day: DayOfWeek) => {
    setTrackForm((prev) => {
      const exists = prev.allowedDays.includes(day);
      const nextDays = exists
        ? prev.allowedDays.filter((d) => d !== day)
        : DAY_ORDER.filter((d) => d === day || prev.allowedDays.includes(d));
      return { ...prev, allowedDays: nextDays };
    });
  };

  const addFixedSlotDraft = () => {
    setTrackForm((prev) => ({
      ...prev,
      fixedSlots: [
        ...prev.fixedSlots,
        { day: 'sat', startHhmm: '18:00', postMidnight: false, durationMinutes: 60 }
      ]
    }));
  };

  const updateFixedSlotDraft = (index: number, patch: Partial<FixedSlotDraft>) => {
    setTrackForm((prev) => ({
      ...prev,
      fixedSlots: prev.fixedSlots.map((slot, i) => (i === index ? { ...slot, ...patch } : slot))
    }));
  };

  const removeFixedSlotDraft = (index: number) => {
    setTrackForm((prev) => ({
      ...prev,
      fixedSlots: prev.fixedSlots.filter((_, i) => i !== index)
    }));
  };

  const handleSaveTrack = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = trackForm.name.trim();
    if (!trimmed) {
      setTrackError('نام مورد نمی‌تواند خالی باشد.');
      return;
    }
    if (!trackForm.categoryId) {
      setTrackError('لطفاً یک دسته‌بندی انتخاب کنید.');
      return;
    }
    const targetMinutes =
      Math.max(0, Math.round(Number(trackForm.targetHours) || 0)) * 60 +
      Math.max(0, Math.round(Number(trackForm.targetMinutes) || 0));
    if (targetMinutes < 15) {
      setTrackError('هدف زمانی باید حداقل ۱۵ دقیقه باشد.');
      return;
    }
    const minSess = Math.max(15, Math.round(Number(trackForm.minSessionMinutes) || 30));
    const maxSess = Math.max(minSess, Math.round(Number(trackForm.maxSessionMinutes) || minSess));

    if (trackForm.cadenceType === 'specific_days' && trackForm.allowedDays.length === 0) {
      setTrackError('حداقل یک روز هفته را انتخاب کنید.');
      return;
    }
    if (trackForm.cadenceType === 'fixed_slots' && trackForm.fixedSlots.length === 0) {
      setTrackError('حداقل یک اسلات ثابت اضافه کنید.');
      return;
    }

    const fixedSlots: FixedSlot[] | undefined =
      trackForm.cadenceType === 'fixed_slots'
        ? trackForm.fixedSlots.map((slot) => ({
            day: slot.day,
            startMinute: timeInputToMinute(slot.startHhmm, slot.postMidnight),
            durationMinutes: Math.max(15, Math.round(Number(slot.durationMinutes) || 30))
          }))
        : undefined;

    const payload = {
      name: trimmed,
      categoryId: trackForm.categoryId,
      targetScope: trackForm.targetScope,
      targetMinutes,
      energyRequired: trackForm.energyRequired,
      minSessionMinutes: minSess,
      maxSessionMinutes: maxSess,
      cadence: {
        type: trackForm.cadenceType,
        timesPerWeek:
          trackForm.cadenceType === 'times_per_week'
            ? Math.min(7, Math.max(1, trackForm.timesPerWeek))
            : undefined,
        allowedDays:
          trackForm.cadenceType === 'weekends_only'
            ? (['thu', 'fri'] as DayOfWeek[])
            : trackForm.cadenceType === 'specific_days'
              ? trackForm.allowedDays
              : undefined,
        fixedSlots,
        preferSpread: trackForm.preferSpread
      },
      isOptionalFiller: trackForm.isOptionalFiller,
      notes: trackForm.notes.trim() || undefined
    };

    if (trackForm.id) {
      updateTrackItem(trackForm.id, payload);
    } else {
      addTrackItem({ ...payload, active: true });
    }
    setTrackSheetOpen(false);
  };

  // --- Deadline Form Handlers ---
  const openNewDeadlineSheet = () => {
    setDeadlineError(null);
    setDeadlineForm({
      id: null,
      title: '',
      dueDate: addDays(today, 5),
      estimatedHours: 2,
      estimatedMinutes: 0,
      priority: 2,
      energyRequired: 'deep',
      minSessionMinutes: 30,
      maxSessionMinutes: 90,
      categoryId: '',
      trackItemId: '',
      notes: ''
    });
    setDeadlineSheetOpen(true);
  };

  const openEditDeadlineSheet = (task: DeadlineTask) => {
    setDeadlineError(null);
    const hm = minutesToHoursAndMinutes(task.estimatedMinutes);
    setDeadlineForm({
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
      estimatedHours: hm.hours,
      estimatedMinutes: hm.minutes,
      priority: task.priority,
      energyRequired: task.energyRequired,
      minSessionMinutes: task.minSessionMinutes,
      maxSessionMinutes: task.maxSessionMinutes,
      categoryId: task.categoryId ?? '',
      trackItemId: task.trackItemId ?? '',
      notes: task.notes ?? ''
    });
    setDeadlineSheetOpen(true);
  };

  const handleSaveDeadline = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = deadlineForm.title.trim();
    if (!trimmed) {
      setDeadlineError('عنوان کار ددلاین‌دار نمی‌تواند خالی باشد.');
      return;
    }
    if (!deadlineForm.dueDate) {
      setDeadlineError('تاریخ ددلاین را مشخص کنید.');
      return;
    }
    const estimatedMinutes =
      Math.max(0, Math.round(Number(deadlineForm.estimatedHours) || 0)) * 60 +
      Math.max(0, Math.round(Number(deadlineForm.estimatedMinutes) || 0));
    if (estimatedMinutes < 15) {
      setDeadlineError('تخمین زمان کل باید حداقل ۱۵ دقیقه باشد.');
      return;
    }
    const minSess = Math.max(15, Math.round(Number(deadlineForm.minSessionMinutes) || 30));
    const maxSess = Math.max(minSess, Math.round(Number(deadlineForm.maxSessionMinutes) || minSess));

    const payload = {
      title: trimmed,
      dueDate: deadlineForm.dueDate,
      estimatedMinutes,
      priority: deadlineForm.priority,
      energyRequired: deadlineForm.energyRequired,
      minSessionMinutes: minSess,
      maxSessionMinutes: maxSess,
      categoryId: deadlineForm.categoryId || undefined,
      trackItemId: deadlineForm.trackItemId || undefined,
      notes: deadlineForm.notes.trim() || undefined
    };

    if (deadlineForm.id) {
      updateDeadlineTask(deadlineForm.id, payload);
    } else {
      addDeadlineTask(payload);
    }
    setDeadlineSheetOpen(false);
  };

  const selectableTrackItemsForDeadline = useMemo(() => {
    if (!deadlineForm.categoryId) return state.trackItems;
    return state.trackItems.filter((t) => t.categoryId === deadlineForm.categoryId);
  }, [deadlineForm.categoryId, state.trackItems]);

  const inputClass =
    'w-full min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500';
  const labelClass = 'block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5';

  return (
    <div className="space-y-4 pb-6">
      {/* Segmented Tab Header */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/90 p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('tracks')}
          className={`min-h-11 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all ${
            activeTab === 'tracks'
              ? 'bg-white dark:bg-indigo-600 text-indigo-700 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Layers className="h-4 w-4 shrink-0" />
          <span className="truncate">دسته‌ها و کارهای پیوسته</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('deadlines')}
          className={`min-h-11 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all ${
            activeTab === 'deadlines'
              ? 'bg-white dark:bg-indigo-600 text-indigo-700 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Target className="h-4 w-4 shrink-0" />
          <span className="truncate">کارهای ددلاین‌دار</span>
          {deadlineCounts.active > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                activeTab === 'deadlines'
                  ? 'bg-indigo-100 dark:bg-white/20 text-indigo-700 dark:text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {toPersianDigits(deadlineCounts.active)}
            </span>
          )}
        </button>
      </div>

      {/* TAB 1: Categories & Track Items */}
      {activeTab === 'tracks' && (
        <div className="space-y-4">
          {/* Weekly Budget Overview Bar */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  توزیع بودجه هفتگی
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  ظرفیت آزاد کل هفته: {formatDurationFa(totalWeeklyFreeMinutes)}
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                {budgetOverview.percentFloorSum > 0 && (
                  <span className="rounded-full bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-1 font-semibold text-indigo-700 dark:text-indigo-300">
                    کف درصدی: {toPersianDigits(budgetOverview.percentFloorSum)}٪
                  </span>
                )}
                {budgetOverview.minuteFloorSum > 0 && (
                  <span className="rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    کف ثابت: {formatDurationCompact(budgetOverview.minuteFloorSum)}
                  </span>
                )}
              </div>
            </div>

            {/* Segmented allocation bar */}
            <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              {budgetOverview.segments.map((seg) => {
                if (seg.percentShare <= 0) return null;
                const scale =
                  budgetOverview.hasWarning &&
                  budgetOverview.combinedMinutes > 0 &&
                  totalWeeklyFreeMinutes > 0
                    ? Math.min(1, totalWeeklyFreeMinutes / budgetOverview.combinedMinutes)
                    : 1;
                const widthPct = Math.max(1, seg.percentShare * scale);
                return (
                  <div
                    key={seg.id}
                    title={`${seg.name}: ${toPersianDigits(Math.round(seg.percentShare))}٪ (${formatDurationCompact(seg.approxMinutes)})`}
                    style={{ width: `${widthPct}%`, backgroundColor: seg.color }}
                    className="h-full border-l border-white/40 dark:border-slate-900/50 first:border-l-0 transition-all"
                  />
                );
              })}
            </div>

            {/* Mini legend */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
              <span>
                جمع معادل کف‌ها:{' '}
                <strong className="text-slate-900 dark:text-slate-200">
                  {formatDurationCompact(budgetOverview.combinedMinutes)}
                </strong>{' '}
                از {formatDurationCompact(totalWeeklyFreeMinutes)}
              </span>
              {budgetOverview.segments.slice(0, 6).map((seg) => (
                <span key={seg.id} className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span>{seg.name}</span>
                </span>
              ))}
            </div>

            {budgetOverview.hasWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="space-y-0.5">
                  <p className="font-bold">هشدار سرریز کف بودجه دسته‌ها</p>
                  {budgetOverview.isPercentOverflow && (
                    <p>
                      جمع کف‌های درصدی ({toPersianDigits(budgetOverview.percentFloorSum)}٪) از ۱۰۰٪
                      بیشتر است.
                    </p>
                  )}
                  {budgetOverview.isMinuteOverflow && (
                    <p>
                      جمع کف‌های ساعتی ({formatDurationFa(budgetOverview.minuteFloorSum)}) از ظرفیت
                      آزاد هفته ({formatDurationFa(totalWeeklyFreeMinutes)}) بیشتر است.
                    </p>
                  )}
                  {!budgetOverview.isPercentOverflow &&
                    !budgetOverview.isMinuteOverflow &&
                    budgetOverview.isCombinedOverflow && (
                      <p>
                        مجموع معادل کف‌های درصدی و ثابت ({formatDurationFa(budgetOverview.combinedMinutes)})
                        از کل ظرفیت هفته بیشتر است.
                      </p>
                    )}
                </div>
              </div>
            )}
          </section>

          {/* Add Category Button */}
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              دسته‌بندی‌ها ({toPersianDigits(sortedCategories.length)})
            </h3>
            <button
              type="button"
              onClick={openNewCategorySheet}
              className="min-h-11 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] px-4 text-xs sm:text-sm font-bold text-white shadow-sm transition-all"
            >
              <Plus className="h-4 w-4" />
              <span>دسته جدید</span>
            </button>
          </div>

          {/* Empty categories state */}
          {sortedCategories.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/50 dark:bg-slate-900/40 p-8 text-center space-y-2">
              <Layers className="h-8 w-8 mx-auto text-slate-400" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                هنوز دسته‌بندی‌ای تعریف نشده است
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                برای شروع، اولین دسته زندگی یا رشد شخصی خود را بسازید.
              </p>
            </div>
          )}

          {/* Category Cards */}
          <div className="space-y-4">
            {sortedCategories.map((cat, catIdx) => {
              const items = state.trackItems
                .filter((t) => t.categoryId === cat.id)
                .slice()
                .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
              const catDeleteKey = `cat:${cat.id}`;

              return (
                <article
                  key={cat.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden shadow-xs"
                >
                  {/* Category Header */}
                  <div className="p-3.5 sm:p-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="mt-1 h-4 w-4 rounded-md shrink-0 shadow-xs"
                          style={{ backgroundColor: cat.color }}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                              #{toPersianDigits(cat.priority)}
                            </span>
                            <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                              {cat.name}
                            </h4>
                            {cat.isOptional && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-teal-500/25 bg-teal-500/10 px-2 py-0.5 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                                <Sparkles className="h-2.5 w-2.5" />
                                اختیاری
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="rounded-full bg-slate-100 dark:bg-slate-800/90 px-2 py-0.5 font-medium text-slate-700 dark:text-slate-300">
                              {cat.minBudgetMode === 'percent'
                                ? `کف بودجه: ${toPersianDigits(cat.minBudgetValue)}٪`
                                : `کف بودجه: ${formatDurationCompact(cat.minBudgetValue)}/هفته`}
                            </span>
                            <span>{toPersianDigits(items.length)} مورد</span>
                          </div>
                        </div>
                      </div>

                      {/* Category Action Buttons */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveCategoryPriority(cat.id, 'up')}
                          disabled={catIdx === 0}
                          aria-label="افزایش اولویت دسته"
                          className="min-h-11 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveCategoryPriority(cat.id, 'down')}
                          disabled={catIdx === sortedCategories.length - 1}
                          aria-label="کاهش اولویت دسته"
                          className="min-h-11 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditCategorySheet(cat)}
                          aria-label="ویرایش دسته"
                          className="min-h-11 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-indigo-600 hover:bg-indigo-500/10 transition-colors"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteKey((prev) =>
                              prev === catDeleteKey ? null : catDeleteKey
                            )
                          }
                          aria-label="حذف دسته"
                          className="min-h-11 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {confirmDeleteKey === catDeleteKey && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                        <span>
                          دسته «{cat.name}» و {toPersianDigits(items.length)} مورد داخل آن حذف شوند؟
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="min-h-9 rounded-lg px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                          >
                            انصراف
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              deleteCategory(cat.id);
                              setConfirmDeleteKey(null);
                            }}
                            className="min-h-9 rounded-lg px-3 bg-rose-600 hover:bg-rose-500 text-white font-bold"
                          >
                            تایید حذف
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Track Items */}
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {items.length === 0 ? (
                      <p className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                        هنوز مورد پیوسته‌ای در این دسته ثبت نشده است.
                      </p>
                    ) : (
                      items.map((item, itemIdx) => {
                        const itemDeleteKey = `trk:${item.id}`;
                        return (
                          <div
                            key={item.id}
                            className={`p-3.5 sm:px-4 space-y-2.5 transition-opacity ${
                              item.active ? '' : 'opacity-60 bg-slate-50/70 dark:bg-slate-950/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 shrink-0">
                                    {toPersianDigits(item.priority)}
                                  </span>
                                  <span
                                    className={`text-sm font-bold text-slate-900 dark:text-slate-100 ${
                                      item.active ? '' : 'line-through'
                                    }`}
                                  >
                                    {item.name}
                                  </span>
                                  {!item.active && (
                                    <span className="rounded-full bg-slate-500/15 border border-slate-500/25 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                      متوقف
                                    </span>
                                  )}
                                  {item.isOptionalFiller && (
                                    <span className="rounded-full bg-teal-500/10 border border-teal-500/25 px-2 py-0.5 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                                      زمان‌پرکن
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 px-2 py-0.5 font-semibold text-indigo-700 dark:text-indigo-300">
                                    <Clock className="h-3 w-3" />
                                    {formatDurationCompact(item.targetMinutes)}/
                                    {item.targetScope === 'weekly' ? 'هفته' : 'ماه'}
                                  </span>
                                  <span className="rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 font-medium text-slate-700 dark:text-slate-300">
                                    {getCadenceSummary(item)}
                                  </span>
                                  <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-600 dark:text-slate-400">
                                    {toPersianDigits(item.minSessionMinutes)}–
                                    {toPersianDigits(item.maxSessionMinutes)}د
                                  </span>
                                  <EnergyBadge energy={item.energyRequired} compact />
                                </div>
                              </div>
                            </div>

                            {/* Item Action Row (thumb-friendly) */}
                            <div className="flex items-center justify-between gap-1 pt-0.5">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => moveTrackItemPriority(item.id, 'up')}
                                  disabled={itemIdx === 0}
                                  aria-label="بالا بردن اولویت مورد"
                                  className="min-h-10 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
                                >
                                  <ArrowUp className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveTrackItemPriority(item.id, 'down')}
                                  disabled={itemIdx === items.length - 1}
                                  aria-label="پایین آوردن اولویت مورد"
                                  className="min-h-10 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
                                >
                                  <ArrowDown className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTrackItem(item.id, { active: !item.active })
                                  }
                                  aria-label={item.active ? 'توقف موقت' : 'فعال‌سازی مجدد'}
                                  className={`min-h-10 rounded-xl px-2.5 inline-flex items-center gap-1 text-xs font-semibold transition-colors ${
                                    item.active
                                      ? 'text-amber-700 dark:text-amber-300 hover:bg-amber-500/10'
                                      : 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10'
                                  }`}
                                >
                                  {item.active ? (
                                    <>
                                      <Pause className="h-3.5 w-3.5" />
                                      <span>توقف</span>
                                    </>
                                  ) : (
                                    <>
                                      <Play className="h-3.5 w-3.5" />
                                      <span>فعال</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditTrackSheet(item)}
                                  aria-label="ویرایش مورد"
                                  className="min-h-10 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-indigo-600 hover:bg-indigo-500/10 transition-colors"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDeleteKey((prev) =>
                                      prev === itemDeleteKey ? null : itemDeleteKey
                                    )
                                  }
                                  aria-label="حذف مورد"
                                  className="min-h-10 min-w-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-500/10 transition-colors"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>

                            {confirmDeleteKey === itemDeleteKey && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                                <span>آیا «{item.name}» حذف شود؟</span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(null)}
                                    className="min-h-9 rounded-lg px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                                  >
                                    انصراف
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      deleteTrackItem(item.id);
                                      setConfirmDeleteKey(null);
                                    }}
                                    className="min-h-9 rounded-lg px-3 bg-rose-600 hover:bg-rose-500 text-white font-bold"
                                  >
                                    حذف
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Add TrackItem Inside Category */}
                  <div className="border-t border-slate-100 dark:border-slate-800/80 p-2.5">
                    <button
                      type="button"
                      onClick={() => openNewTrackSheet(cat.id)}
                      className="w-full min-h-11 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 hover:bg-indigo-500/5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Plus className="h-4 w-4" />
                      <span>افزودن مورد جدید</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Deadline Tasks */}
      {activeTab === 'deadlines' && (
        <div className="space-y-4">
          {/* Filter Chips + Add Button */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
              {(
                [
                  { id: 'active', label: 'فعال' },
                  { id: 'completed', label: 'تکمیل‌شده' },
                  { id: 'dropped', label: 'رهاشده' }
                ] as const
              ).map((chip) => {
                const selected = deadlineFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setDeadlineFilter(chip.id)}
                    className={`min-h-11 shrink-0 rounded-xl px-3.5 text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${
                      selected
                        ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                        selected
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {toPersianDigits(deadlineCounts[chip.id])}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={openNewDeadlineSheet}
              className="min-h-11 shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] px-4 text-xs sm:text-sm font-bold text-white shadow-sm transition-all"
            >
              <Plus className="h-4 w-4" />
              <span>کار ددلاین‌دار جدید</span>
            </button>
          </div>

          {filteredDeadlines.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/50 dark:bg-slate-900/40 p-8 text-center space-y-2">
              <Target className="h-8 w-8 mx-auto text-slate-400" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                موردی در این بخش نیست
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {deadlineFilter === 'active'
                  ? 'برای کارهای دارای موعد تحویل، دکمه «کار ددلاین‌دار جدید» را بزنید.'
                  : 'هنوز موردی با این وضعیت ثبت نشده است.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDeadlines.map((task) => {
                const prio = getPriorityMeta(task.priority);
                const daysBadge = getDaysLeftBadge(task.dueDate, today, task.status);
                const linkedCat = task.categoryId ? categoryMap.get(task.categoryId) : undefined;
                const linkedTrack = task.trackItemId ? trackMap.get(task.trackItemId) : undefined;
                const progressPct =
                  task.estimatedMinutes > 0
                    ? Math.min(100, Math.round((task.completedMinutes / task.estimatedMinutes) * 100))
                    : 0;
                const dlDeleteKey = `dl:${task.id}`;

                return (
                  <article
                    key={task.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${prio.className}`}
                          >
                            {prio.label}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${daysBadge.className}`}
                          >
                            {daysBadge.label}
                          </span>
                        </div>
                        <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                          {task.title}
                        </h4>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5" />
                            {formatDisplayDate(task.dueDate, state.settings.calendarDisplay)}
                          </span>
                          <EnergyBadge energy={task.energyRequired} compact />
                          {linkedCat && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: linkedCat.color }}
                              />
                              {linkedCat.name}
                            </span>
                          )}
                          {linkedTrack && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                              <Link2 className="h-3 w-3" />
                              {linkedTrack.name}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">
                          پیشرفت: {formatDurationCompact(task.completedMinutes)} از{' '}
                          {formatDurationCompact(task.estimatedMinutes)}
                        </span>
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {toPersianDigits(progressPct)}٪
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            task.status === 'completed'
                              ? 'bg-emerald-500'
                              : diffDays(today, task.dueDate) < 0 && task.status === 'active'
                                ? 'bg-rose-500'
                                : 'bg-indigo-500'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    {task.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/50 rounded-xl px-3 py-2">
                        {task.notes}
                      </p>
                    )}

                    {/* Actions */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div>
                        {task.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => completeDeadlineTask(task.id)}
                            className="min-h-11 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 text-xs font-bold text-white shadow-xs transition-colors"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>تکمیل</span>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditDeadlineSheet(task)}
                          aria-label="ویرایش کار ددلاین‌دار"
                          className="min-h-11 min-w-11 rounded-xl flex items-center justify-center text-slate-500 hover:text-indigo-600 hover:bg-indigo-500/10 transition-colors"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteKey((prev) =>
                              prev === dlDeleteKey ? null : dlDeleteKey
                            )
                          }
                          aria-label="حذف کار ددلاین‌دار"
                          className="min-h-11 min-w-11 rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {confirmDeleteKey === dlDeleteKey && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                        <span>آیا «{task.title}» حذف شود؟</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="min-h-9 rounded-lg px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                          >
                            انصراف
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              deleteDeadlineTask(task.id);
                              setConfirmDeleteKey(null);
                            }}
                            className="min-h-9 rounded-lg px-3 bg-rose-600 hover:bg-rose-500 text-white font-bold"
                          >
                            حذف
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* BottomSheet: Category Editor */}
      <BottomSheet
        open={catSheetOpen}
        onClose={() => setCatSheetOpen(false)}
        title={catForm.id ? 'ویرایش دسته‌بندی' : 'دسته‌بندی جدید'}
        subtitle="کف بودجه تضمین‌شده و اولویت این دسته را تعیین کنید"
      >
        <form onSubmit={handleSaveCategory} className="space-y-4">
          <div>
            <label className={labelClass} htmlFor="cat-name">
              نام دسته
            </label>
            <input
              id="cat-name"
              type="text"
              value={catForm.name}
              onChange={(e) => setCatForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="مثلاً: رشد فنی و شغلی"
              className={inputClass}
            />
          </div>

          <div>
            <span className={labelClass}>رنگ شاخص</span>
            <div className="flex flex-wrap items-center gap-2.5">
              {COLOR_SWATCHES.map((hex) => {
                const selected = catForm.color === hex;
                return (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setCatForm((p) => ({ ...p, color: hex }))}
                    aria-label={`انتخاب رنگ ${hex}`}
                    style={{ backgroundColor: hex }}
                    className={`h-10 w-10 rounded-xl flex items-center justify-center transition-transform ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-slate-900 scale-105'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                  >
                    {selected && <Check className="h-5 w-5 text-white drop-shadow" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <span className={labelClass}>نوع کف بودجه تضمینی</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  setCatForm((p) => ({
                    ...p,
                    minBudgetMode: 'percent',
                    minBudgetValue: Math.min(100, p.minBudgetMode === 'percent' ? p.minBudgetValue : 15)
                  }))
                }
                className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                  catForm.minBudgetMode === 'percent'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                درصد از هفته (٪)
              </button>
              <button
                type="button"
                onClick={() =>
                  setCatForm((p) => ({
                    ...p,
                    minBudgetMode: 'minutes_week',
                    minBudgetValue: p.minBudgetMode === 'minutes_week' ? p.minBudgetValue : 180
                  }))
                }
                className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                  catForm.minBudgetMode === 'minutes_week'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                دقیقه ثابت در هفته
              </button>
            </div>
          </div>

          <div>
            <label className={labelClass} htmlFor="cat-budget-val">
              {catForm.minBudgetMode === 'percent' ? 'مقدار کف بودجه (۰ تا ۱۰۰ درصد)' : 'مقدار کف بودجه (دقیقه در هفته)'}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="cat-budget-val"
                type="number"
                min={0}
                max={catForm.minBudgetMode === 'percent' ? 100 : 10080}
                step={catForm.minBudgetMode === 'percent' ? 5 : 15}
                value={catForm.minBudgetValue}
                onChange={(e) =>
                  setCatForm((p) => ({ ...p, minBudgetValue: Number(e.target.value) || 0 }))
                }
                className={inputClass}
              />
              <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">
                {catForm.minBudgetMode === 'percent'
                  ? `≈ ${formatDurationCompact((totalWeeklyFreeMinutes * catForm.minBudgetValue) / 100)}`
                  : formatDurationCompact(catForm.minBudgetValue)}
              </span>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 cursor-pointer min-h-11">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                دسته اختیاری / زمان‌پرکن
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                موارد این دسته هشدار غفلت تولید نمی‌کنند و زمان‌های خالی را پر می‌کنند.
              </p>
            </div>
            <input
              type="checkbox"
              checked={catForm.isOptional}
              onChange={(e) => setCatForm((p) => ({ ...p, isOptional: e.target.checked }))}
              className="h-5 w-5 rounded accent-indigo-600 shrink-0"
            />
          </label>

          {catError && (
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{catError}</p>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCatSheetOpen(false)}
              className="flex-1 min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="flex-1 min-h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-sm"
            >
              {catForm.id ? 'ذخیره تغییرات' : 'ایجاد دسته'}
            </button>
          </div>
        </form>
      </BottomSheet>

      {/* BottomSheet: TrackItem Editor */}
      <BottomSheet
        open={trackSheetOpen}
        onClose={() => setTrackSheetOpen(false)}
        title={trackForm.id ? 'ویرایش مورد پیوسته' : 'مورد پیوسته جدید'}
        subtitle="هدف زمانی، ریتم تکرار و سطح انرژی مورد نیاز را تنظیم کنید"
      >
        <form onSubmit={handleSaveTrack} className="space-y-4">
          <div>
            <label className={labelClass} htmlFor="trk-name">
              نام مورد
            </label>
            <input
              id="trk-name"
              type="text"
              value={trackForm.name}
              onChange={(e) => setTrackForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="مثلاً: مطالعه سیستم دیزاین"
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass} htmlFor="trk-cat">
                دسته‌بندی
              </label>
              <select
                id="trk-cat"
                value={trackForm.categoryId}
                onChange={(e) => setTrackForm((p) => ({ ...p, categoryId: e.target.value }))}
                className={inputClass}
              >
                {sortedCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className={labelClass}>بازه هدف</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(['weekly', 'monthly'] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setTrackForm((p) => ({ ...p, targetScope: sc }))}
                    className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                      trackForm.targetScope === sc
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {sc === 'weekly' ? 'هفتگی' : 'ماهانه'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Target duration */}
          <div>
            <span className={labelClass}>
              هدف زمانی ({trackForm.targetScope === 'weekly' ? 'در هفته' : 'در ماه'})
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="relative flex items-center">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={trackForm.targetHours}
                  onChange={(e) =>
                    setTrackForm((p) => ({ ...p, targetHours: Number(e.target.value) || 0 }))
                  }
                  className={`${inputClass} pl-12`}
                />
                <span className="absolute left-3 text-xs text-slate-500 pointer-events-none">ساعت</span>
              </label>
              <label className="relative flex items-center">
                <input
                  type="number"
                  min={0}
                  max={59}
                  step={5}
                  value={trackForm.targetMinutes}
                  onChange={(e) =>
                    setTrackForm((p) => ({ ...p, targetMinutes: Number(e.target.value) || 0 }))
                  }
                  className={`${inputClass} pl-14`}
                />
                <span className="absolute left-3 text-xs text-slate-500 pointer-events-none">دقیقه</span>
              </label>
            </div>
          </div>

          {/* Energy required */}
          <div>
            <span className={labelClass}>سطح انرژی مورد نیاز</span>
            <div className="grid grid-cols-3 gap-1.5">
              {ENERGY_OPTIONS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setTrackForm((p) => ({ ...p, energyRequired: lvl }))}
                  className={`min-h-11 rounded-xl border px-2 text-[11px] font-bold transition-colors ${
                    trackForm.energyRequired === lvl
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {ENERGY_LABELS_FA[lvl]}
                </button>
              ))}
            </div>
          </div>

          {/* Session min-max */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className={labelClass} htmlFor="trk-min-s">
                حداقل طول هر جلسه (دقیقه)
              </label>
              <input
                id="trk-min-s"
                type="number"
                min={15}
                step={5}
                value={trackForm.minSessionMinutes}
                onChange={(e) =>
                  setTrackForm((p) => ({ ...p, minSessionMinutes: Number(e.target.value) || 15 }))
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="trk-max-s">
                حداکثر طول هر جلسه (دقیقه)
              </label>
              <input
                id="trk-max-s"
                type="number"
                min={15}
                step={5}
                value={trackForm.maxSessionMinutes}
                onChange={(e) =>
                  setTrackForm((p) => ({ ...p, maxSessionMinutes: Number(e.target.value) || 30 }))
                }
                className={inputClass}
              />
            </div>
          </div>

          {/* Cadence */}
          <div className="space-y-3">
            <label className={labelClass} htmlFor="trk-cadence">
              الگوی تکرار (Cadence)
            </label>
            <select
              id="trk-cadence"
              value={trackForm.cadenceType}
              onChange={(e) =>
                setTrackForm((p) => ({
                  ...p,
                  cadenceType: e.target.value as CadenceType,
                  allowedDays:
                    e.target.value === 'specific_days' && p.allowedDays.length === 0
                      ? ['sat', 'mon', 'wed']
                      : p.allowedDays,
                  fixedSlots:
                    e.target.value === 'fixed_slots' && p.fixedSlots.length === 0
                      ? [{ day: 'sat', startHhmm: '18:00', postMidnight: false, durationMinutes: 60 }]
                      : p.fixedSlots
                }))
              }
              className={inputClass}
            >
              {(Object.keys(CADENCE_LABELS) as CadenceType[]).map((type) => (
                <option key={type} value={type}>
                  {CADENCE_LABELS[type]}
                </option>
              ))}
            </select>

            {trackForm.cadenceType === 'times_per_week' && (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  تعداد جلسه در هفته
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setTrackForm((p) => ({
                        ...p,
                        timesPerWeek: Math.max(1, p.timesPerWeek - 1)
                      }))
                    }
                    className="h-10 w-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-lg"
                  >
                    −
                  </button>
                  <span className="min-w-8 text-center text-sm font-bold text-slate-900 dark:text-slate-100">
                    {toPersianDigits(trackForm.timesPerWeek)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setTrackForm((p) => ({
                        ...p,
                        timesPerWeek: Math.min(7, p.timesPerWeek + 1)
                      }))
                    }
                    className="h-10 w-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-lg"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            {trackForm.cadenceType === 'specific_days' && (
              <div>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                  روزهای مجاز هفته را انتخاب کنید:
                </span>
                <div className="grid grid-cols-7 gap-1.5">
                  {DAY_ORDER.map((day) => {
                    const selected = trackForm.allowedDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleAllowedDay(day)}
                        aria-label={DAY_LABELS_FA[day]}
                        title={DAY_LABELS_FA[day]}
                        className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                          selected
                            ? 'border-indigo-500 bg-indigo-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {DAY_SHORT_FA[day]}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {trackForm.cadenceType === 'fixed_slots' && (
              <div className="space-y-2.5">
                {trackForm.fixedSlots.map((slot, idx) => {
                  const startMin = timeInputToMinute(slot.startHhmm, slot.postMidnight);
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                          اسلات {toPersianDigits(idx + 1)} ·{' '}
                          {formatTimeRange(startMin, startMin + Math.max(15, slot.durationMinutes))}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFixedSlotDraft(idx)}
                          aria-label="حذف اسلات"
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={slot.day}
                          onChange={(e) =>
                            updateFixedSlotDraft(idx, { day: e.target.value as DayOfWeek })
                          }
                          className="min-h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
                        >
                          {DAY_ORDER.map((d) => (
                            <option key={d} value={d}>
                              {DAY_LABELS_FA[d]}
                            </option>
                          ))}
                        </select>
                        <input
                          type="time"
                          dir="ltr"
                          value={slot.startHhmm}
                          onChange={(e) =>
                            updateFixedSlotDraft(idx, { startHhmm: e.target.value })
                          }
                          className="min-h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs dark:[color-scheme:dark]"
                        />
                        <input
                          type="number"
                          min={15}
                          step={15}
                          value={slot.durationMinutes}
                          onChange={(e) =>
                            updateFixedSlotDraft(idx, {
                              durationMinutes: Number(e.target.value) || 30
                            })
                          }
                          placeholder="دقیقه"
                          className="min-h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
                        />
                      </div>
                      <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={slot.postMidnight}
                          onChange={(e) =>
                            updateFixedSlotDraft(idx, { postMidnight: e.target.checked })
                          }
                          className="h-4 w-4 accent-indigo-600"
                        />
                        <span>بعد از نیمه‌شب (بامداد همین روز)</span>
                      </label>
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={addFixedSlotDraft}
                  className="w-full min-h-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-bold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/5 inline-flex items-center justify-center gap-1"
                >
                  <Plus className="h-4 w-4" />
                  <span>افزودن اسلات ثابت</span>
                </button>
              </div>
            )}
          </div>

          {/* Toggles */}
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-3 cursor-pointer min-h-11">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                پخش در روزهای مختلف
              </span>
              <input
                type="checkbox"
                checked={trackForm.preferSpread}
                onChange={(e) => setTrackForm((p) => ({ ...p, preferSpread: e.target.checked }))}
                className="h-5 w-5 accent-indigo-600"
              />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-3 cursor-pointer min-h-11">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                زمان‌پرکن اختیاری
              </span>
              <input
                type="checkbox"
                checked={trackForm.isOptionalFiller}
                onChange={(e) =>
                  setTrackForm((p) => ({ ...p, isOptionalFiller: e.target.checked }))
                }
                className="h-5 w-5 accent-indigo-600"
              />
            </label>
          </div>

          <div>
            <label className={labelClass} htmlFor="trk-notes">
              یادداشت (اختیاری)
            </label>
            <textarea
              id="trk-notes"
              rows={2}
              value={trackForm.notes}
              onChange={(e) => setTrackForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="توضیحات کوتاه یا معیار انجام..."
              className={inputClass}
            />
          </div>

          {trackError && (
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{trackError}</p>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTrackSheetOpen(false)}
              className="flex-1 min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="flex-1 min-h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-sm"
            >
              {trackForm.id ? 'ذخیره تغییرات' : 'افزودن مورد'}
            </button>
          </div>
        </form>
      </BottomSheet>

      {/* BottomSheet: Deadline Editor */}
      <BottomSheet
        open={deadlineSheetOpen}
        onClose={() => setDeadlineSheetOpen(false)}
        title={deadlineForm.id ? 'ویرایش کار ددلاین‌دار' : 'کار ددلاین‌دار جدید'}
        subtitle="زمان‌بندی هوشمند، این کار را قبل از موعد تحویل در اسلات‌های مناسب قرار می‌دهد"
      >
        <form onSubmit={handleSaveDeadline} className="space-y-4">
          <div>
            <label className={labelClass} htmlFor="dl-title">
              عنوان کار
            </label>
            <input
              id="dl-title"
              type="text"
              value={deadlineForm.title}
              onChange={(e) => setDeadlineForm((p) => ({ ...p, title: e.target.value }))}
              placeholder="مثلاً: تحویل گزارش معماری سرویس"
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass} htmlFor="dl-due">
                تاریخ ددلاین
              </label>
              <input
                id="dl-due"
                type="date"
                dir="ltr"
                value={deadlineForm.dueDate}
                onChange={(e) => setDeadlineForm((p) => ({ ...p, dueDate: e.target.value }))}
                className={`${inputClass} dark:[color-scheme:dark]`}
              />
            </div>

            <div>
              <span className={labelClass}>اولویت</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { val: 1, label: 'فوری' },
                    { val: 2, label: 'بالا' },
                    { val: 3, label: 'عادی' }
                  ] as const
                ).map((p) => (
                  <button
                    key={p.val}
                    type="button"
                    onClick={() => setDeadlineForm((prev) => ({ ...prev, priority: p.val }))}
                    className={`min-h-11 rounded-xl border text-xs font-bold transition-colors ${
                      deadlineForm.priority === p.val
                        ? p.val === 1
                          ? 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-200'
                          : p.val === 2
                            ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-200'
                            : 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Estimated total time */}
          <div className="space-y-2">
            <span className={labelClass}>تخمین کل زمان مورد نیاز</span>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="relative flex items-center">
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={deadlineForm.estimatedHours}
                  onChange={(e) =>
                    setDeadlineForm((p) => ({
                      ...p,
                      estimatedHours: Number(e.target.value) || 0
                    }))
                  }
                  className={`${inputClass} pl-12`}
                />
                <span className="absolute left-3 text-xs text-slate-500 pointer-events-none">ساعت</span>
              </label>
              <label className="relative flex items-center">
                <input
                  type="number"
                  min={0}
                  max={59}
                  step={15}
                  value={deadlineForm.estimatedMinutes}
                  onChange={(e) =>
                    setDeadlineForm((p) => ({
                      ...p,
                      estimatedMinutes: Number(e.target.value) || 0
                    }))
                  }
                  className={`${inputClass} pl-14`}
                />
                <span className="absolute left-3 text-xs text-slate-500 pointer-events-none">دقیقه</span>
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 4, 6, 8].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() =>
                    setDeadlineForm((p) => ({ ...p, estimatedHours: h, estimatedMinutes: 0 }))
                  }
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {toPersianDigits(h)} ساعت
                </button>
              ))}
            </div>
          </div>

          {/* Energy required */}
          <div>
            <span className={labelClass}>سطح انرژی</span>
            <div className="grid grid-cols-3 gap-1.5">
              {ENERGY_OPTIONS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDeadlineForm((p) => ({ ...p, energyRequired: lvl }))}
                  className={`min-h-11 rounded-xl border px-2 text-[11px] font-bold transition-colors ${
                    deadlineForm.energyRequired === lvl
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {ENERGY_LABELS_FA[lvl]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className={labelClass} htmlFor="dl-min-s">
                حداقل جلسه (دقیقه)
              </label>
              <input
                id="dl-min-s"
                type="number"
                min={15}
                step={5}
                value={deadlineForm.minSessionMinutes}
                onChange={(e) =>
                  setDeadlineForm((p) => ({
                    ...p,
                    minSessionMinutes: Number(e.target.value) || 15
                  }))
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="dl-max-s">
                حداکثر جلسه (دقیقه)
              </label>
              <input
                id="dl-max-s"
                type="number"
                min={15}
                step={5}
                value={deadlineForm.maxSessionMinutes}
                onChange={(e) =>
                  setDeadlineForm((p) => ({
                    ...p,
                    maxSessionMinutes: Number(e.target.value) || 30
                  }))
                }
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass} htmlFor="dl-cat">
                اتصال به دسته‌بندی (اختیاری)
              </label>
              <select
                id="dl-cat"
                value={deadlineForm.categoryId}
                onChange={(e) =>
                  setDeadlineForm((p) => ({
                    ...p,
                    categoryId: e.target.value,
                    trackItemId: ''
                  }))
                }
                className={inputClass}
              >
                <option value="">بدون دسته</option>
                {sortedCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="dl-trk">
                اتصال به مورد پیوسته (اختیاری)
              </label>
              <select
                id="dl-trk"
                value={deadlineForm.trackItemId}
                onChange={(e) => setDeadlineForm((p) => ({ ...p, trackItemId: e.target.value }))}
                className={inputClass}
              >
                <option value="">بدون اتصال</option>
                {selectableTrackItemsForDeadline.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelClass} htmlFor="dl-notes">
              یادداشت (اختیاری)
            </label>
            <textarea
              id="dl-notes"
              rows={2}
              value={deadlineForm.notes}
              onChange={(e) => setDeadlineForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="نکات یا زیرمراحل..."
              className={inputClass}
            />
          </div>

          {deadlineError && (
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {deadlineError}
            </p>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDeadlineSheetOpen(false)}
              className="flex-1 min-h-11 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="flex-1 min-h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-sm"
            >
              {deadlineForm.id ? 'ذخیره تغییرات' : 'افزودن کار'}
            </button>
          </div>
        </form>
      </BottomSheet>
    </div>
  );
};
