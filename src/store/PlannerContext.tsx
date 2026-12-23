import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import type {
  CarryoverItem,
  Category,
  CheckInBlockDecision,
  DayOfWeek,
  DayOverride,
  DeadlineTask,
  GistSyncConfig,
  PlannerSettings,
  PlannerState,
  ScheduledBlock,
  TimeWindow,
  TrackItem,
  UnplannedLogInput
} from '../types/domain';
import { createDefaultState } from '../data/defaultSeed';
import { replanFromDate } from '../engine/scheduler';
import {
  applyCheckIn,
  detectPendingCarryovers,
  resolveCarryoverItem
} from '../engine/carryover';
import {
  exportStateToJson,
  importStateFromJson,
  loadPlannerState,
  requestPersistentStorage,
  savePlannerState,
  type StoragePersistenceInfo
} from '../storage/db';
import {
  pullStateFromGist,
  pushStateToGist,
  type GistSyncResult
} from '../storage/gistSync';
import { generateId, getTodayStr } from '../utils/date';

export interface CheckInResult {
  newCarryoverPrompts: CarryoverItem[];
  replanDiff: { changedDays: number; addedBlocks: number; removedBlocks: number };
}

export interface PlannerContextValue {
  state: PlannerState;
  isLoading: boolean;
  today: string;
  storageInfo: StoragePersistenceInfo | null;
  syncStatus: 'idle' | 'pushing' | 'pulling';
  toastMessage: string | null;
  showToast: (message: string) => void;

  // Schedule & Manual overrides
  replan: (fromDate?: string) => void;
  moveOrEditBlock: (
    blockId: string,
    patch: {
      date?: string;
      startMinute?: number;
      endMinute?: number;
      isPinned?: boolean;
      title?: string;
    },
    autoReplan?: boolean
  ) => void;
  togglePinBlock: (blockId: string) => void;
  deleteBlock: (blockId: string, autoReplan?: boolean) => void;
  addManualBlock: (
    block: Omit<ScheduledBlock, 'id' | 'isPinned' | 'status' | 'reason'>,
    autoReplan?: boolean
  ) => void;
  setDayOverride: (date: string, override: DayOverride | null) => void;

  // Check-in & Carryover
  submitCheckIn: (
    date: string,
    decisions: CheckInBlockDecision[],
    unplannedLogs: UnplannedLogInput[]
  ) => CheckInResult;
  resolveCarryover: (
    carryoverId: string,
    decision: { action: 'carry_over' | 'drop'; carriedMinutes?: number; newDueDate?: string }
  ) => void;

  // Categories
  addCategory: (cat: Omit<Category, 'id' | 'priority'>) => void;
  updateCategory: (id: string, patch: Partial<Category>) => void;
  deleteCategory: (id: string) => void;
  moveCategoryPriority: (id: string, direction: 'up' | 'down') => void;

  // TrackItems
  addTrackItem: (item: Omit<TrackItem, 'id' | 'priority'>) => void;
  updateTrackItem: (id: string, patch: Partial<TrackItem>) => void;
  deleteTrackItem: (id: string) => void;
  moveTrackItemPriority: (id: string, direction: 'up' | 'down') => void;

  // Deadlines
  addDeadlineTask: (
    task: Omit<DeadlineTask, 'id' | 'completedMinutes' | 'status' | 'createdAt'>
  ) => void;
  updateDeadlineTask: (id: string, patch: Partial<DeadlineTask>) => void;
  deleteDeadlineTask: (id: string) => void;
  completeDeadlineTask: (id: string) => void;

  // Availability & Settings
  updateDayAvailability: (day: DayOfWeek, windows: TimeWindow[]) => void;
  updateSettings: (patch: Partial<PlannerSettings>) => void;
  updateGistSyncConfig: (patch: Partial<GistSyncConfig>) => void;

  // Cloud Sync & Backup
  pushToGist: () => Promise<GistSyncResult>;
  pullFromGist: () => Promise<void>;
  exportJson: () => string;
  importJson: (jsonText: string) => void;
  resetToDefaultSeed: () => void;
}

const PlannerContext = createContext<PlannerContextValue | null>(null);

function normalizePriorities<T extends { priority: number }>(items: T[]): T[] {
  return [...items]
    .sort((a, b) => a.priority - b.priority)
    .map((item, idx) => ({ ...item, priority: idx + 1 }));
}

export const PlannerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const today = useMemo(() => getTodayStr(), []);
  const [state, setState] = useState<PlannerState>(() =>
    replanFromDate(createDefaultState(today), today)
  );
  const [isLoading, setIsLoading] = useState(true);
  const [storageInfo, setStorageInfo] = useState<StoragePersistenceInfo | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'pushing' | 'pulling'>('idle');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const stateRef = useRef<PlannerState>(state);
  stateRef.current = state;

  const hydratedRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const autoSyncTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  // Apply dark/light class to root HTML element
  useEffect(() => {
    const root = document.documentElement;
    if (state.settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.settings.theme]);

  // Initial load from IndexedDB + persistent storage request
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [loaded, persistence] = await Promise.all([
          loadPlannerState(),
          requestPersistentStorage()
        ]);
        if (cancelled) return;
        setStorageInfo(persistence);

        let initial: PlannerState;
        if (loaded) {
          const detected = detectPendingCarryovers(loaded, today);
          initial =
            detected.length > 0
              ? {
                  ...loaded,
                  carryoverItems: [...loaded.carryoverItems, ...detected]
                }
              : loaded;
          // Ensure horizon has blocks from today onward if empty
          const hasFuture = initial.scheduledBlocks.some((b) => b.date >= today);
          if (!hasFuture) {
            initial = replanFromDate(initial, today);
          }
        } else {
          initial = replanFromDate(createDefaultState(today), today);
          await savePlannerState(initial);
        }

        if (!cancelled) {
          hydratedRef.current = true;
          setState(initial);
          setIsLoading(false);
        }
      } catch {
        if (!cancelled) {
          hydratedRef.current = true;
          setIsLoading(false);
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [today]);

  // Persist to IndexedDB on every change after hydration + optional debounced GitHub Gist auto-sync
  const scheduleAutoSync = useCallback((next: PlannerState) => {
    if (!next.settings.gistSync.autoSync || !next.settings.gistSync.token.trim()) return;
    if (autoSyncTimerRef.current !== null) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(async () => {
      autoSyncTimerRef.current = null;
      try {
        setSyncStatus('pushing');
        const res = await pushStateToGist(stateRef.current);
        setState((prev) => {
          const synced: PlannerState = {
            ...prev,
            settings: {
              ...prev.settings,
              gistSync: {
                ...prev.settings.gistSync,
                gistId: res.gistId,
                lastSyncedAt: res.syncedAt,
                lastSyncError: undefined
              }
            }
          };
          void savePlannerState(synced);
          return synced;
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'خطا در همگام‌سازی خودکار';
        setState((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            gistSync: {
              ...prev.settings.gistSync,
              lastSyncError: msg
            }
          }
        }));
      } finally {
        setSyncStatus('idle');
      }
    }, 2500);
  }, []);

  const commitState = useCallback(
    (updater: (prev: PlannerState) => PlannerState, options?: { skipAutoSync?: boolean }) => {
      setState((prev) => {
        const next = updater(prev);
        stateRef.current = next;
        if (hydratedRef.current) {
          void savePlannerState(next);
          if (!options?.skipAutoSync) {
            scheduleAutoSync(next);
          }
        }
        return next;
      });
    },
    [scheduleAutoSync]
  );

  const replan = useCallback(
    (fromDate?: string) => {
      const target = fromDate ?? today;
      commitState((prev) => replanFromDate(prev, target));
      showToast('برنامه با قوانین دترمینیستیک بازچینی شد');
    },
    [commitState, showToast, today]
  );

  const moveOrEditBlock = useCallback(
    (
      blockId: string,
      patch: {
        date?: string;
        startMinute?: number;
        endMinute?: number;
        isPinned?: boolean;
        title?: string;
      },
      autoReplan = true
    ) => {
      commitState((prev) => {
        const updatedBlocks = prev.scheduledBlocks.map((b) => {
          if (b.id !== blockId) return b;
          return {
            ...b,
            ...patch,
            isPinned: patch.isPinned ?? true,
            reason: 'جابه‌جایی دستی (قفل‌شده)'
          };
        });
        const next: PlannerState = {
          ...prev,
          scheduledBlocks: updatedBlocks,
          updatedAt: new Date().toISOString()
        };
        return autoReplan ? replanFromDate(next, today) : next;
      });
      showToast('تغییر بلاک ذخیره و قفل شد');
    },
    [commitState, showToast, today]
  );

  const togglePinBlock = useCallback(
    (blockId: string) => {
      commitState((prev) => ({
        ...prev,
        scheduledBlocks: prev.scheduledBlocks.map((b) =>
          b.id === blockId ? { ...b, isPinned: !b.isPinned } : b
        ),
        updatedAt: new Date().toISOString()
      }));
    },
    [commitState]
  );

  const deleteBlock = useCallback(
    (blockId: string, autoReplan = false) => {
      commitState((prev) => {
        const next: PlannerState = {
          ...prev,
          scheduledBlocks: prev.scheduledBlocks.filter((b) => b.id !== blockId),
          updatedAt: new Date().toISOString()
        };
        return autoReplan ? replanFromDate(next, today) : next;
      });
      showToast('بلاک از برنامه حذف شد');
    },
    [commitState, showToast, today]
  );

  const addManualBlock = useCallback(
    (
      block: Omit<ScheduledBlock, 'id' | 'isPinned' | 'status' | 'reason'>,
      autoReplan = true
    ) => {
      commitState((prev) => {
        const created: ScheduledBlock = {
          ...block,
          id: generateId('blk_man'),
          isPinned: true,
          status: 'planned',
          reason: 'اضافه‌شده دستی (قفل‌شده)'
        };
        const next: PlannerState = {
          ...prev,
          scheduledBlocks: [...prev.scheduledBlocks, created],
          updatedAt: new Date().toISOString()
        };
        return autoReplan ? replanFromDate(next, today) : next;
      });
      showToast('بلاک دستی به برنامه اضافه شد');
    },
    [commitState, showToast, today]
  );

  const setDayOverride = useCallback(
    (date: string, override: DayOverride | null) => {
      commitState((prev) => {
        const nextOverrides = { ...prev.dayOverrides };
        if (override === null) {
          delete nextOverrides[date];
        } else {
          nextOverrides[date] = override;
        }
        const next: PlannerState = {
          ...prev,
          dayOverrides: nextOverrides,
          updatedAt: new Date().toISOString()
        };
        const replanStart = date < today ? today : date;
        return replanFromDate(next, replanStart);
      });
      showToast(override ? 'ظرفیت روز تغییر کرد و برنامه ری‌پلن شد' : 'ظرفیت پیش‌فرض روز بازیابی شد');
    },
    [commitState, showToast, today]
  );

  const submitCheckIn = useCallback(
    (
      date: string,
      decisions: CheckInBlockDecision[],
      unplannedLogs: UnplannedLogInput[]
    ): CheckInResult => {
      const result = applyCheckIn(stateRef.current, date, decisions, unplannedLogs);
      commitState(() => result.nextState);
      showToast('گزارش ثبت شد و روزهای آینده بازبرنامه‌ریزی شدند');
      return {
        newCarryoverPrompts: result.newCarryoverPrompts,
        replanDiff: result.replanDiff
      };
    },
    [commitState, showToast]
  );

  const resolveCarryover = useCallback(
    (
      carryoverId: string,
      decision: { action: 'carry_over' | 'drop'; carriedMinutes?: number; newDueDate?: string }
    ) => {
      commitState((prev) => resolveCarryoverItem(prev, carryoverId, decision, today));
      showToast(
        decision.action === 'carry_over'
          ? 'کسری به روزهای آینده منتقل و ری‌پلن شد'
          : 'کسری رها شد و به برنامه جدید منتقل نمی‌شود'
      );
    },
    [commitState, showToast, today]
  );

  const addCategory = useCallback(
    (cat: Omit<Category, 'id' | 'priority'>) => {
      commitState((prev) => {
        const nextCat: Category = {
          ...cat,
          id: generateId('cat'),
          priority: prev.categories.length + 1
        };
        const next: PlannerState = {
          ...prev,
          categories: [...prev.categories, nextCat],
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('دسته‌بندی جدید اضافه شد');
    },
    [commitState, showToast, today]
  );

  const updateCategory = useCallback(
    (id: string, patch: Partial<Category>) => {
      commitState((prev) => {
        const next: PlannerState = {
          ...prev,
          categories: prev.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('دسته‌بندی ویرایش شد');
    },
    [commitState, showToast, today]
  );

  const deleteCategory = useCallback(
    (id: string) => {
      commitState((prev) => {
        const categories = normalizePriorities(prev.categories.filter((c) => c.id !== id));
        const trackItems = prev.trackItems.filter((t) => t.categoryId !== id);
        const next: PlannerState = {
          ...prev,
          categories,
          trackItems,
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('دسته‌بندی حذف شد');
    },
    [commitState, showToast, today]
  );

  const moveCategoryPriority = useCallback(
    (id: string, direction: 'up' | 'down') => {
      commitState((prev) => {
        const sorted = [...prev.categories].sort((a, b) => a.priority - b.priority);
        const idx = sorted.findIndex((c) => c.id === id);
        if (idx === -1) return prev;
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= sorted.length) return prev;
        const copy = [...sorted];
        [copy[idx], copy[swapIdx]] = [copy[swapIdx], copy[idx]];
        const normalized = copy.map((c, i) => ({ ...c, priority: i + 1 }));
        const next: PlannerState = {
          ...prev,
          categories: normalized,
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
    },
    [commitState, today]
  );

  const addTrackItem = useCallback(
    (item: Omit<TrackItem, 'id' | 'priority'>) => {
      commitState((prev) => {
        const sameCatCount = prev.trackItems.filter((t) => t.categoryId === item.categoryId).length;
        const created: TrackItem = {
          ...item,
          id: generateId('trk'),
          priority: sameCatCount + 1
        };
        const next: PlannerState = {
          ...prev,
          trackItems: [...prev.trackItems, created],
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('آیتم جدید اضافه و برنامه‌ریزی شد');
    },
    [commitState, showToast, today]
  );

  const updateTrackItem = useCallback(
    (id: string, patch: Partial<TrackItem>) => {
      commitState((prev) => {
        const next: PlannerState = {
          ...prev,
          trackItems: prev.trackItems.map((t) => (t.id === id ? { ...t, ...patch } : t)),
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('قوانین آیتم به‌روزرسانی شد');
    },
    [commitState, showToast, today]
  );

  const deleteTrackItem = useCallback(
    (id: string) => {
      commitState((prev) => {
        const target = prev.trackItems.find((t) => t.id === id);
        const remaining = prev.trackItems.filter((t) => t.id !== id);
        const normalized = target
          ? remaining.map((t) => t).map((t) => {
              if (t.categoryId !== target.categoryId) return t;
              const siblings = remaining
                .filter((s) => s.categoryId === target.categoryId)
                .sort((a, b) => a.priority - b.priority);
              return { ...t, priority: siblings.findIndex((s) => s.id === t.id) + 1 };
            })
          : remaining;
        const next: PlannerState = {
          ...prev,
          trackItems: normalized,
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('آیتم حذف شد');
    },
    [commitState, showToast, today]
  );

  const moveTrackItemPriority = useCallback(
    (id: string, direction: 'up' | 'down') => {
      commitState((prev) => {
        const target = prev.trackItems.find((t) => t.id === id);
        if (!target) return prev;
        const siblings = prev.trackItems
          .filter((t) => t.categoryId === target.categoryId)
          .sort((a, b) => a.priority - b.priority);
        const idx = siblings.findIndex((t) => t.id === id);
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) return prev;
        const copy = [...siblings];
        [copy[idx], copy[swapIdx]] = [copy[swapIdx], copy[idx]];
        const rankMap = new Map<string, number>();
        copy.forEach((item, i) => rankMap.set(item.id, i + 1));

        const next: PlannerState = {
          ...prev,
          trackItems: prev.trackItems.map((t) =>
            rankMap.has(t.id) ? { ...t, priority: rankMap.get(t.id)! } : t
          ),
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
    },
    [commitState, today]
  );

  const addDeadlineTask = useCallback(
    (task: Omit<DeadlineTask, 'id' | 'completedMinutes' | 'status' | 'createdAt'>) => {
      commitState((prev) => {
        const created: DeadlineTask = {
          ...task,
          id: generateId('dl'),
          completedMinutes: 0,
          status: 'active',
          createdAt: new Date().toISOString()
        };
        const next: PlannerState = {
          ...prev,
          deadlineTasks: [...prev.deadlineTasks, created],
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('کار ددلاین‌دار اضافه و زمان‌بندی شد');
    },
    [commitState, showToast, today]
  );

  const updateDeadlineTask = useCallback(
    (id: string, patch: Partial<DeadlineTask>) => {
      commitState((prev) => {
        const next: PlannerState = {
          ...prev,
          deadlineTasks: prev.deadlineTasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('کار ددلاین‌دار ویرایش شد');
    },
    [commitState, showToast, today]
  );

  const deleteDeadlineTask = useCallback(
    (id: string) => {
      commitState((prev) => {
        const next: PlannerState = {
          ...prev,
          deadlineTasks: prev.deadlineTasks.filter((t) => t.id !== id),
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('کار ددلاین‌دار حذف شد');
    },
    [commitState, showToast, today]
  );

  const completeDeadlineTask = useCallback(
    (id: string) => {
      commitState((prev) => {
        const nowIso = new Date().toISOString();
        const next: PlannerState = {
          ...prev,
          deadlineTasks: prev.deadlineTasks.map((t) =>
            t.id === id
              ? {
                  ...t,
                  status: 'completed',
                  completedMinutes: Math.max(t.completedMinutes, t.estimatedMinutes),
                  completedAt: nowIso
                }
              : t
          ),
          updatedAt: nowIso
        };
        return replanFromDate(next, today);
      });
      showToast('کار ددلاین‌دار تکمیل شد');
    },
    [commitState, showToast, today]
  );

  const updateDayAvailability = useCallback(
    (day: DayOfWeek, windows: TimeWindow[]) => {
      commitState((prev) => {
        const next: PlannerState = {
          ...prev,
          weeklyAvailability: {
            ...prev.weeklyAvailability,
            [day]: windows
          },
          updatedAt: new Date().toISOString()
        };
        return replanFromDate(next, today);
      });
      showToast('الگوی زمانی هفته به‌روزرسانی و ری‌پلن شد');
    },
    [commitState, showToast, today]
  );

  const updateSettings = useCallback(
    (patch: Partial<PlannerSettings>) => {
      commitState((prev) => {
        const nextSettings: PlannerSettings = { ...prev.settings, ...patch };
        const needsReplan =
          patch.horizonDays !== undefined ||
          patch.bufferMinutes !== undefined ||
          patch.fillOptionalTime !== undefined;
        const next: PlannerState = {
          ...prev,
          settings: nextSettings,
          updatedAt: new Date().toISOString()
        };
        return needsReplan ? replanFromDate(next, today) : next;
      });
    },
    [commitState, today]
  );

  const updateGistSyncConfig = useCallback(
    (patch: Partial<GistSyncConfig>) => {
      commitState(
        (prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            gistSync: {
              ...prev.settings.gistSync,
              ...patch
            }
          }
        }),
        { skipAutoSync: true }
      );
    },
    [commitState]
  );

  const pushToGist = useCallback(async (): Promise<GistSyncResult> => {
    setSyncStatus('pushing');
    try {
      const res = await pushStateToGist(stateRef.current);
      commitState(
        (prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            gistSync: {
              ...prev.settings.gistSync,
              gistId: res.gistId,
              lastSyncedAt: res.syncedAt,
              lastSyncError: undefined
            }
          }
        }),
        { skipAutoSync: true }
      );
      showToast('بکاپ با موفقیت روی Private Gist گیت‌هاب ذخیره شد');
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در ارسال به گیت‌هاب';
      updateGistSyncConfig({ lastSyncError: msg });
      showToast(msg);
      throw err;
    } finally {
      setSyncStatus('idle');
    }
  }, [commitState, showToast, updateGistSyncConfig]);

  const pullFromGist = useCallback(async (): Promise<void> => {
    setSyncStatus('pulling');
    try {
      const cfg = stateRef.current.settings.gistSync;
      const { state: remoteState } = await pullStateFromGist({
        token: cfg.token,
        gistId: cfg.gistId
      });
      const merged: PlannerState = {
        ...remoteState,
        settings: {
          ...remoteState.settings,
          gistSync: {
            ...remoteState.settings.gistSync,
            token: cfg.token,
            gistId: cfg.gistId,
            autoSync: cfg.autoSync,
            lastSyncedAt: new Date().toISOString(),
            lastSyncError: undefined
          }
        }
      };
      commitState(() => merged, { skipAutoSync: true });
      showToast('اطلاعات از گیت‌هاب بازیابی شد');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در دریافت از گیت‌هاب';
      updateGistSyncConfig({ lastSyncError: msg });
      showToast(msg);
      throw err;
    } finally {
      setSyncStatus('idle');
    }
  }, [commitState, showToast, updateGistSyncConfig]);

  const exportJson = useCallback(() => {
    return exportStateToJson(stateRef.current);
  }, []);

  const importJson = useCallback(
    (jsonText: string) => {
      const parsed = importStateFromJson(jsonText, stateRef.current.settings.gistSync.token);
      commitState(() => parsed, { skipAutoSync: true });
      showToast('بکاپ JSON با موفقیت بازیابی شد');
    },
    [commitState, showToast]
  );

  const resetToDefaultSeed = useCallback(() => {
    commitState(
      (prev) => {
        const fresh = replanFromDate(createDefaultState(today), today);
        return {
          ...fresh,
          settings: {
            ...fresh.settings,
            gistSync: prev.settings.gistSync
          }
        };
      },
      { skipAutoSync: true }
    );
    showToast('داده‌ها به برنامه پیش‌فرض اولیه بازنشانی شد');
  }, [commitState, showToast, today]);

  const value = useMemo<PlannerContextValue>(
    () => ({
      state,
      isLoading,
      today,
      storageInfo,
      syncStatus,
      toastMessage,
      showToast,
      replan,
      moveOrEditBlock,
      togglePinBlock,
      deleteBlock,
      addManualBlock,
      setDayOverride,
      submitCheckIn,
      resolveCarryover,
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
      completeDeadlineTask,
      updateDayAvailability,
      updateSettings,
      updateGistSyncConfig,
      pushToGist,
      pullFromGist,
      exportJson,
      importJson,
      resetToDefaultSeed
    }),
    [
      state,
      isLoading,
      today,
      storageInfo,
      syncStatus,
      toastMessage,
      showToast,
      replan,
      moveOrEditBlock,
      togglePinBlock,
      deleteBlock,
      addManualBlock,
      setDayOverride,
      submitCheckIn,
      resolveCarryover,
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
      completeDeadlineTask,
      updateDayAvailability,
      updateSettings,
      updateGistSyncConfig,
      pushToGist,
      pullFromGist,
      exportJson,
      importJson,
      resetToDefaultSeed
    ]
  );

  return <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>;
};

export function usePlanner(): PlannerContextValue {
  const ctx = useContext(PlannerContext);
  if (!ctx) {
    throw new Error('usePlanner must be used inside PlannerProvider');
  }
  return ctx;
}
