import type {
  Category,
  DayOfWeek,
  DeadlineTask,
  EnergyLevel,
  PlannerState,
  ScheduledBlock,
  ScheduleResult,
  SchedulerWarning,
  TimeWindow,
  TrackItem
} from '../types/domain';
import {
  addDays,
  diffDays,
  getDateRange,
  getDayOfWeek,
  getMonthRange,
  getWeekEndFri,
  getWeekKey,
  getWeekStartSat
} from '../utils/date';

export interface GenerateScheduleOptions {
  startDate: string;
  horizonDays?: number;
}

interface FreeSegment {
  date: string;
  startMinute: number;
  endMinute: number;
  energy: EnergyLevel;
  windowId: string;
}

interface WeekBucket {
  weekIndex: number;
  weekStartSat: string;
  weekEndFri: string;
  weekKey: string;
  dates: string[];
  weekFreeMinutes: number;
}

interface TrackWeekBudget {
  effectiveTarget: number;
  loggedMinutes: number;
  pinnedPlannedMinutes: number;
  scheduledMinutes: number;
  scheduledThisWeekInOwnMonth: number;
  sessionsCount: number;
  daysUsed: Set<string>;
  hasActiveCarryover: boolean;
  extraSessionsAllowed: number;
  isMonthly: boolean;
  monthlyExtraCarry: number;
  monthlyLogged: number;
  monthlyDroppedOrPending: number;
  monthlyPriorPlannedBeforeStart: number;
  remainingWeeksInMonth: number;
}

const ENERGY_SHORT_FA: Record<EnergyLevel, string> = {
  light: 'سبک',
  medium: 'متوسط',
  deep: 'عمیق'
};

/** Compare two strings deterministically using ASCII/code-unit order */
function cmpStr(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function cloneWindow(w: TimeWindow): TimeWindow {
  return { ...w };
}

function sortWindows(windows: TimeWindow[]): TimeWindow[] {
  return windows
    .filter((w) => w.endMinute > w.startMinute)
    .map(cloneWindow)
    .sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute || cmpStr(a.id, b.id));
}

export function getEffectiveWindowsForDate(state: PlannerState, dateStr: string): TimeWindow[] {
  if (Object.prototype.hasOwnProperty.call(state.dayOverrides, dateStr)) {
    const override = state.dayOverrides[dateStr];
    if (override.mode === 'unavailable') return [];
    return sortWindows(override.windows);
  }
  const dow = getDayOfWeek(dateStr);
  return sortWindows(state.weeklyAvailability[dow] ?? []);
}

export function getWeeklyFreeMinutes(state: PlannerState, weekStartSat: string): number {
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const dateStr = addDays(weekStartSat, i);
    const windows = getEffectiveWindowsForDate(state, dateStr);
    for (const w of windows) {
      total += Math.max(0, w.endMinute - w.startMinute);
    }
  }
  return total;
}

function carveSegments(
  segments: FreeSegment[],
  date: string,
  occStart: number,
  occEnd: number,
  bufferMinutes: number
): FreeSegment[] {
  const bufStart = occStart - bufferMinutes;
  const bufEnd = occEnd + bufferMinutes;
  const next: FreeSegment[] = [];

  for (const seg of segments) {
    if (seg.date !== date || bufEnd <= seg.startMinute || bufStart >= seg.endMinute) {
      next.push(seg);
      continue;
    }
    if (bufStart > seg.startMinute) {
      next.push({
        date: seg.date,
        startMinute: seg.startMinute,
        endMinute: bufStart,
        energy: seg.energy,
        windowId: seg.windowId
      });
    }
    if (bufEnd < seg.endMinute) {
      next.push({
        date: seg.date,
        startMinute: bufEnd,
        endMinute: seg.endMinute,
        energy: seg.energy,
        windowId: seg.windowId
      });
    }
  }

  return next;
}

function getAllowedDaysSet(item: TrackItem): Set<DayOfWeek> | null {
  const { type, allowedDays } = item.cadence;
  if (type === 'weekends_only') {
    if (allowedDays && allowedDays.length > 0) return new Set(allowedDays);
    return new Set<DayOfWeek>(['thu', 'fri']);
  }
  if (type === 'specific_days') {
    if (allowedDays && allowedDays.length > 0) return new Set(allowedDays);
    return null;
  }
  if (allowedDays && allowedDays.length > 0) {
    return new Set(allowedDays);
  }
  return null;
}

/**
 * Returns preference tier for a given required energy and slot energy,
 * or null if incompatible. Lower tier = stronger preference.
 * Deep tasks strictly NEVER match light slots.
 */
function getEnergyTier(
  required: EnergyLevel,
  slotEnergy: EnergyLevel,
  allowDeepFallbackToMedium: boolean
): number | null {
  if (required === 'light') {
    if (slotEnergy === 'light') return 0;
    if (slotEnergy === 'medium') return 1;
    return 2;
  }
  if (required === 'medium') {
    if (slotEnergy === 'medium') return 0;
    if (slotEnergy === 'deep') return 1;
    return null;
  }
  // required === 'deep'
  if (slotEnergy === 'deep') return 0;
  if (slotEnergy === 'medium' && allowDeepFallbackToMedium) return 1;
  return null;
}

function makeUniqueBlockId(
  usedIds: Set<string>,
  date: string,
  startMinute: number,
  refId: string
): string {
  const base = `blk_${date}_${startMinute}_${refId}`;
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  let suffix = 2;
  while (usedIds.has(`${base}_${suffix}`)) {
    suffix++;
  }
  const id = `${base}_${suffix}`;
  usedIds.add(id);
  return id;
}

function sortBlocks(blocks: ScheduledBlock[]): ScheduledBlock[] {
  return [...blocks].sort(
    (a, b) => cmpStr(a.date, b.date) || a.startMinute - b.startMinute || cmpStr(a.id, b.id)
  );
}

function hasOverlap(
  blocks: ScheduledBlock[],
  date: string,
  startMinute: number,
  endMinute: number
): boolean {
  for (const b of blocks) {
    if (b.date !== date) continue;
    if (startMinute < b.endMinute && endMinute > b.startMinute) {
      return true;
    }
  }
  return false;
}

function getDaysSinceLastLog(
  lastLogDateByTrack: Map<string, string>,
  trackItemId: string,
  referenceDate: string
): number {
  const lastDate = lastLogDateByTrack.get(trackItemId);
  if (!lastDate) return 999;
  return Math.max(0, diffDays(lastDate, referenceDate));
}

function countRemainingWeeksInMonth(weekStartSat: string, monthEnd: string): number {
  const remainingDaysInMonth = diffDays(weekStartSat, monthEnd) + 1;
  return Math.max(1, Math.ceil(remainingDaysInMonth / 7));
}

function getSessionCap(item: TrackItem): number | null {
  if (item.cadence.type === 'daily') {
    return 7;
  }
  if (item.cadence.timesPerWeek && item.cadence.timesPerWeek > 0) {
    return item.cadence.timesPerWeek;
  }
  return null;
}

export function generateSchedule(
  state: PlannerState,
  options: GenerateScheduleOptions
): ScheduleResult {
  const startDate = options.startDate;
  const horizonDays = options.horizonDays ?? (state.settings.horizonDays || 14);
  const bufferMinutes = Math.max(0, state.settings.bufferMinutes || 0);

  if (horizonDays <= 0) {
    return {
      blocks: [],
      warnings: [],
      summary: {
        startDate,
        endDate: startDate,
        totalFreeMinutes: 0,
        totalScheduledMinutes: 0,
        deadlineScheduledMinutes: 0,
        categoryMinutes: {}
      }
    };
  }

  const endDate = addDays(startDate, horizonDays - 1);
  const horizonDates = getDateRange(startDate, endDate);
  const warnings: SchedulerWarning[] = [];
  const warningIds = new Set<string>();

  const pushWarning = (w: SchedulerWarning): void => {
    if (warningIds.has(w.id)) return;
    warningIds.add(w.id);
    warnings.push(w);
  };

  // Build lookup maps
  const categoryById = new Map<string, Category>();
  for (const cat of state.categories) {
    categoryById.set(cat.id, cat);
  }
  const activeCategories = state.categories
    .filter((c) => !c.archived)
    .sort((a, b) => a.priority - b.priority || cmpStr(a.id, b.id));

  const trackById = new Map<string, TrackItem>();
  for (const t of state.trackItems) {
    trackById.set(t.id, t);
  }

  const activeTracks = state.trackItems
    .filter((t) => t.active && categoryById.has(t.categoryId) && !categoryById.get(t.categoryId)?.archived)
    .sort((a, b) => {
      const ca = categoryById.get(a.categoryId)!;
      const cb = categoryById.get(b.categoryId)!;
      return ca.priority - cb.priority || a.priority - b.priority || cmpStr(a.id, b.id);
    });

  // Group horizon dates into Sat–Fri weeks
  const weeks: WeekBucket[] = [];
  const weekByKey = new Map<string, WeekBucket>();
  for (const date of horizonDates) {
    const wStart = getWeekStartSat(date);
    const wKey = getWeekKey(date);
    let bucket = weekByKey.get(wKey);
    if (!bucket) {
      bucket = {
        weekIndex: weeks.length,
        weekStartSat: wStart,
        weekEndFri: getWeekEndFri(date),
        weekKey: wKey,
        dates: [],
        weekFreeMinutes: getWeeklyFreeMinutes(state, wStart)
      };
      weeks.push(bucket);
      weekByKey.set(wKey, bucket);
    }
    bucket.dates.push(date);
  }

  // Index logs by blockId, by trackItemId, and last log date
  const loggedBlockIds = new Set<string>();
  const lastLogDateByTrack = new Map<string, string>();
  for (const log of state.timeLogs) {
    if (log.blockId) loggedBlockIds.add(log.blockId);
    if (log.trackItemId && log.actualMinutes > 0 && log.date <= endDate) {
      const prev = lastLogDateByTrack.get(log.trackItemId);
      if (!prev || log.date > prev) {
        lastLogDateByTrack.set(log.trackItemId, log.date);
      }
    }
  }

  // Preserve pinned or already-checked-in blocks within the horizon
  const allBlocks: ScheduledBlock[] = [];
  const usedBlockIds = new Set<string>();
  let freeSegments: FreeSegment[] = [];
  let totalFreeMinutes = 0;

  for (const date of horizonDates) {
    const windows = getEffectiveWindowsForDate(state, date);
    for (const w of windows) {
      freeSegments.push({
        date,
        startMinute: w.startMinute,
        endMinute: w.endMinute,
        energy: w.energy,
        windowId: w.id
      });
      totalFreeMinutes += Math.max(0, w.endMinute - w.startMinute);
    }
  }

  const preservedBlocks = state.scheduledBlocks
    .filter((b) => b.date >= startDate && b.date <= endDate && (b.isPinned || b.status !== 'planned'))
    .map((b) => ({ ...b }))
    .sort((a, b) => cmpStr(a.date, b.date) || a.startMinute - b.startMinute || cmpStr(a.id, b.id));

  for (const b of preservedBlocks) {
    allBlocks.push(b);
    usedBlockIds.add(b.id);
    freeSegments = carveSegments(freeSegments, b.date, b.startMinute, b.endMinute, bufferMinutes);
  }

  // Per-week budgets & accounting
  const trackBudgets = new Map<string, Map<string, TrackWeekBudget>>(); // weekKey -> trackItemId -> budget
  const categoryLogged = new Map<string, Map<string, number>>(); // weekKey -> catId -> mins
  const categoryScheduled = new Map<string, Map<string, number>>(); // weekKey -> catId -> mins
  const monthlyScheduledSoFar = new Map<string, Map<string, number>>(); // monthKey -> trackItemId -> mins

  const addCatMinutes = (map: Map<string, Map<string, number>>, weekKey: string, catId: string | undefined, mins: number): void => {
    if (!catId || mins <= 0) return;
    let inner = map.get(weekKey);
    if (!inner) {
      inner = new Map<string, number>();
      map.set(weekKey, inner);
    }
    inner.set(catId, (inner.get(catId) ?? 0) + mins);
  };

  const getCatAccounted = (weekKey: string, catId: string): number => {
    const logged = categoryLogged.get(weekKey)?.get(catId) ?? 0;
    const sched = categoryScheduled.get(weekKey)?.get(catId) ?? 0;
    return logged + sched;
  };

  const addMonthlyScheduled = (monthKey: string, trackItemId: string, mins: number): void => {
    if (mins <= 0) return;
    let inner = monthlyScheduledSoFar.get(monthKey);
    if (!inner) {
      inner = new Map<string, number>();
      monthlyScheduledSoFar.set(monthKey, inner);
    }
    inner.set(trackItemId, (inner.get(trackItemId) ?? 0) + mins);
  };

  const getMonthlyScheduled = (monthKey: string, trackItemId: string): number => {
    return monthlyScheduledSoFar.get(monthKey)?.get(trackItemId) ?? 0;
  };

  for (const week of weeks) {
    const wBudgets = new Map<string, TrackWeekBudget>();
    trackBudgets.set(week.weekKey, wBudgets);

    const monthInfo = getMonthRange(week.weekStartSat);
    const remainingWeeksInMonth = countRemainingWeeksInMonth(week.weekStartSat, monthInfo.end);

    // Pre-sum logged minutes in this Sat–Fri week per category (including deadlines/unplanned)
    for (const log of state.timeLogs) {
      if (log.date >= week.weekStartSat && log.date <= week.weekEndFri && log.actualMinutes > 0) {
        addCatMinutes(categoryLogged, week.weekKey, log.categoryId, log.actualMinutes);
      }
    }

    // Account for preserved blocks in this week without double-counting timeLogs
    for (const b of preservedBlocks) {
      if (b.date < week.weekStartSat || b.date > week.weekEndFri) continue;
      if (b.status === 'skipped') continue;
      if (b.status !== 'planned' && loggedBlockIds.has(b.id)) continue;
      const dur = Math.max(0, b.endMinute - b.startMinute);
      addCatMinutes(categoryScheduled, week.weekKey, b.categoryId, dur);
    }

    // Account for already-planned blocks earlier in the same Sat–Fri week (date < startDate)
    // that replanFromDate preserves untouched
    for (const b of state.scheduledBlocks) {
      if (b.date < week.weekStartSat || b.date >= startDate || b.date > week.weekEndFri) continue;
      if (b.status !== 'planned') continue;
      const dur = Math.max(0, b.endMinute - b.startMinute);
      addCatMinutes(categoryScheduled, week.weekKey, b.categoryId, dur);
    }

    for (const item of activeTracks) {
      let loggedInWeek = 0;
      let loggedInMonth = 0;
      let sessionsCount = 0;
      const daysUsed = new Set<string>();

      for (const log of state.timeLogs) {
        if (log.trackItemId !== item.id) continue;
        if (log.date >= week.weekStartSat && log.date <= week.weekEndFri) {
          if (log.actualMinutes > 0) {
            loggedInWeek += log.actualMinutes;
          }
          if (log.outcome !== 'skipped' && log.actualMinutes > 0) {
            sessionsCount++;
            daysUsed.add(log.date);
          }
        }
        if (
          item.targetScope === 'monthly' &&
          log.date >= monthInfo.start &&
          log.date <= monthInfo.end &&
          log.actualMinutes > 0
        ) {
          loggedInMonth += log.actualMinutes;
        }
      }

      let pinnedPlannedMinutes = 0;
      for (const b of preservedBlocks) {
        if (b.trackItemId !== item.id) continue;
        if (b.date < week.weekStartSat || b.date > week.weekEndFri) continue;
        if (b.status === 'skipped') continue;
        const alreadyLogged = b.status !== 'planned' && loggedBlockIds.has(b.id);
        if (!alreadyLogged) {
          const dur = Math.max(0, b.endMinute - b.startMinute);
          pinnedPlannedMinutes += dur;
          sessionsCount++;
          daysUsed.add(b.date);
        }
      }

      let priorPlannedBeforeStartInMonth = 0;
      for (const b of state.scheduledBlocks) {
        if (b.trackItemId !== item.id) continue;
        if (b.status !== 'planned' || b.date >= startDate) continue;
        if (b.date >= week.weekStartSat && b.date <= week.weekEndFri) {
          const dur = Math.max(0, b.endMinute - b.startMinute);
          pinnedPlannedMinutes += dur;
          sessionsCount++;
          daysUsed.add(b.date);
        }
        if (
          item.targetScope === 'monthly' &&
          b.date >= monthInfo.start &&
          b.date <= monthInfo.end
        ) {
          priorPlannedBeforeStartInMonth += Math.max(0, b.endMinute - b.startMinute);
        }
      }

      // Compute carryover adjustments cleanly without double-counting same-period shortfall
      let extraCarry = 0;
      let droppedOrPendingSamePeriod = 0;
      let hasActiveCarryover = false;
      let extraSessionsAllowed = 0;

      for (const co of state.carryoverItems) {
        if (co.targetType !== 'track_period' && co.targetType !== 'missed_block') continue;
        if (co.refId !== item.id) continue;

        const hasMatchingLog =
          co.targetType === 'missed_block' && loggedBlockIds.has(co.originPeriodKey);
        const isSamePeriod =
          item.targetScope === 'monthly'
            ? co.originDate >= monthInfo.start && co.originDate <= monthInfo.end
            : co.originDate >= week.weekStartSat && co.originDate <= week.weekEndFri;

        if (co.targetType === 'missed_block' && hasMatchingLog && isSamePeriod) {
          if (co.status === 'carry_over') {
            const carried = Math.max(0, co.carriedMinutes ?? co.shortfallMinutes);
            if (carried < co.shortfallMinutes) {
              droppedOrPendingSamePeriod += co.shortfallMinutes - carried;
            } else if (carried > co.shortfallMinutes) {
              extraCarry += carried - co.shortfallMinutes;
            }
            if (carried > 0) {
              hasActiveCarryover = true;
              extraSessionsAllowed += Math.max(1, Math.ceil(carried / Math.max(1, item.maxSessionMinutes)));
            }
          } else if (co.status === 'drop' || co.status === 'pending') {
            droppedOrPendingSamePeriod += Math.max(0, co.shortfallMinutes);
          }
        } else if (co.status === 'carry_over' && week.weekIndex === 0) {
          const carried = Math.max(0, co.carriedMinutes ?? co.shortfallMinutes);
          if (carried > 0) {
            extraCarry += carried;
            hasActiveCarryover = true;
            extraSessionsAllowed += Math.max(1, Math.ceil(carried / Math.max(1, item.maxSessionMinutes)));
          }
        }
      }

      if (item.targetScope === 'monthly') {
        const monthlyRemaining = Math.max(
          0,
          item.targetMinutes + extraCarry - loggedInMonth - droppedOrPendingSamePeriod - priorPlannedBeforeStartInMonth
        );
        const weeklyQuota = Math.ceil(monthlyRemaining / remainingWeeksInMonth);
        const effectiveTarget = Math.max(0, loggedInWeek + pinnedPlannedMinutes + weeklyQuota);
        wBudgets.set(item.id, {
          effectiveTarget,
          loggedMinutes: loggedInWeek,
          pinnedPlannedMinutes,
          scheduledMinutes: 0,
          scheduledThisWeekInOwnMonth: 0,
          sessionsCount,
          daysUsed,
          hasActiveCarryover,
          extraSessionsAllowed,
          isMonthly: true,
          monthlyExtraCarry: extraCarry,
          monthlyLogged: loggedInMonth,
          monthlyDroppedOrPending: droppedOrPendingSamePeriod,
          monthlyPriorPlannedBeforeStart: priorPlannedBeforeStartInMonth,
          remainingWeeksInMonth
        });
      } else {
        const effectiveTarget = Math.max(
          0,
          item.targetMinutes + extraCarry - droppedOrPendingSamePeriod
        );
        wBudgets.set(item.id, {
          effectiveTarget,
          loggedMinutes: loggedInWeek,
          pinnedPlannedMinutes,
          scheduledMinutes: 0,
          scheduledThisWeekInOwnMonth: 0,
          sessionsCount,
          daysUsed,
          hasActiveCarryover,
          extraSessionsAllowed,
          isMonthly: false,
          monthlyExtraCarry: 0,
          monthlyLogged: 0,
          monthlyDroppedOrPending: 0,
          monthlyPriorPlannedBeforeStart: 0,
          remainingWeeksInMonth: 1
        });
      }
    }
  }

  const getTrackRemaining = (weekKey: string, item: TrackItem): number => {
    const b = trackBudgets.get(weekKey)?.get(item.id);
    if (!b) return 0;
    return Math.max(0, b.effectiveTarget - b.loggedMinutes - b.pinnedPlannedMinutes - b.scheduledMinutes);
  };

  const recordTrackAllocation = (
    week: WeekBucket,
    item: TrackItem,
    date: string,
    duration: number,
    isFillerOverflow = false
  ): void => {
    const b = trackBudgets.get(week.weekKey)?.get(item.id);
    if (b) {
      if (!isFillerOverflow) {
        b.scheduledMinutes += duration;
      }
      b.sessionsCount += 1;
      b.daysUsed.add(date);
      if (b.isMonthly && !isFillerOverflow) {
        const monthKey = getMonthRange(date).key;
        addMonthlyScheduled(monthKey, item.id, duration);
        if (monthKey === getMonthRange(week.weekStartSat).key) {
          b.scheduledThisWeekInOwnMonth += duration;
        }
      }
    }
    addCatMinutes(categoryScheduled, week.weekKey, item.categoryId, duration);
  };

  const placeBlock = (
    date: string,
    startMinute: number,
    duration: number,
    payload: Omit<ScheduledBlock, 'id' | 'date' | 'startMinute' | 'endMinute' | 'isPinned' | 'status'>,
    refId: string
  ): ScheduledBlock => {
    const block: ScheduledBlock = {
      id: makeUniqueBlockId(usedBlockIds, date, startMinute, refId),
      date,
      startMinute,
      endMinute: startMinute + duration,
      sourceType: payload.sourceType,
      categoryId: payload.categoryId,
      trackItemId: payload.trackItemId,
      deadlineTaskId: payload.deadlineTaskId,
      title: payload.title,
      energy: payload.energy,
      isPinned: false,
      status: 'planned',
      reason: payload.reason
    };
    allBlocks.push(block);
    freeSegments = carveSegments(freeSegments, date, block.startMinute, block.endMinute, bufferMinutes);
    return block;
  };

  const findBestSegment = (
    dates: string[],
    allowedDays: Set<DayOfWeek> | null,
    requiredEnergy: EnergyLevel,
    minDuration: number,
    preferSpread: boolean,
    daysUsed: Set<string>,
    preferEarlierDate: boolean
  ): { segment: FreeSegment; usedDeepFallback: boolean } | null => {
    const dateSet = new Set(dates);

    const collectCandidates = (allowDeepFallback: boolean): Array<{ seg: FreeSegment; tier: number }> => {
      const list: Array<{ seg: FreeSegment; tier: number }> = [];
      for (const seg of freeSegments) {
        if (!dateSet.has(seg.date)) continue;
        if (allowedDays && !allowedDays.has(getDayOfWeek(seg.date))) continue;
        const len = seg.endMinute - seg.startMinute;
        if (len < minDuration) continue;
        const tier = getEnergyTier(requiredEnergy, seg.energy, allowDeepFallback);
        if (tier === null) continue;
        list.push({ seg, tier });
      }
      return list;
    };

    let usedDeepFallback = false;
    let candidates = collectCandidates(false);
    if (candidates.length === 0 && requiredEnergy === 'deep') {
      candidates = collectCandidates(true);
      if (candidates.length > 0) {
        usedDeepFallback = true;
      }
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      // 1. Strict energy preference tier first (protects deep slots & light slots)
      if (a.tier !== b.tier) return a.tier - b.tier;
      // 2. Spread across distinct days if requested
      if (preferSpread) {
        const aUsed = daysUsed.has(a.seg.date) ? 1 : 0;
        const bUsed = daysUsed.has(b.seg.date) ? 1 : 0;
        if (aUsed !== bUsed) return aUsed - bUsed;
      }
      // 3. Date order
      const dCmp = preferEarlierDate
        ? cmpStr(a.seg.date, b.seg.date)
        : cmpStr(b.seg.date, a.seg.date);
      if (dCmp !== 0) return dCmp;
      // 4. Earlier start minute, then windowId
      if (a.seg.startMinute !== b.seg.startMinute) return a.seg.startMinute - b.seg.startMinute;
      return cmpStr(a.seg.windowId, b.seg.windowId);
    });

    return { segment: candidates[0].seg, usedDeepFallback };
  };

  const canScheduleTrackMore = (week: WeekBucket, item: TrackItem): boolean => {
    const budget = trackBudgets.get(week.weekKey)?.get(item.id);
    if (!budget) return false;
    const cap = getSessionCap(item);
    if (cap !== null) {
      const effectiveCap = cap + budget.extraSessionsAllowed;
      if (budget.sessionsCount >= effectiveCap) return false;
    }
    return true;
  };

  const computeDesiredChunk = (
    item: TrackItem,
    remaining: number,
    budget: TrackWeekBudget,
    capLimit?: number
  ): { minAcceptable: number; desired: number } => {
    const minAcceptable = Math.max(1, Math.min(item.minSessionMinutes, remaining));
    const maxChunk = Math.max(minAcceptable, Math.min(item.maxSessionMinutes, remaining));
    const cap = getSessionCap(item);
    if (cap !== null) {
      const remainingSessions = Math.max(1, cap + budget.extraSessionsAllowed - budget.sessionsCount);
      const ideal = Math.ceil(remaining / remainingSessions);
      let effectiveMax = maxChunk;
      if (capLimit !== undefined) {
        // Never chop a session so short that remaining capped sessions cannot finish the item
        const minForFeasibility = Math.max(
          minAcceptable,
          remaining - (remainingSessions - 1) * item.maxSessionMinutes
        );
        effectiveMax = Math.min(maxChunk, Math.max(minForFeasibility, capLimit));
      }
      const desired = Math.max(minAcceptable, Math.min(effectiveMax, ideal));
      return { minAcceptable, desired };
    }
    const desired =
      capLimit !== undefined ? Math.min(maxChunk, Math.max(minAcceptable, capLimit)) : maxChunk;
    return { minAcceptable, desired };
  };

  // =========================================================================
  // PASS 1: Fixed Recurring Slots
  // =========================================================================
  const fixedTracks = activeTracks.filter(
    (t) => t.cadence.type === 'fixed_slots' && t.cadence.fixedSlots && t.cadence.fixedSlots.length > 0
  );
  for (const week of weeks) {
    for (const item of fixedTracks) {
      const slots = [...(item.cadence.fixedSlots ?? [])].sort(
        (a, b) => cmpStr(a.day, b.day) || a.startMinute - b.startMinute || a.durationMinutes - b.durationMinutes
      );
      for (const date of week.dates) {
        const dow = getDayOfWeek(date);
        const effWindows = getEffectiveWindowsForDate(state, date);
        for (const slot of slots) {
          if (slot.day !== dow || slot.durationMinutes <= 0) continue;
          const slotStart = slot.startMinute;
          const slotEnd = slotStart + slot.durationMinutes;

          // Already covered by a preserved block for this same track item?
          const alreadyCovered = preservedBlocks.some(
            (b) =>
              b.date === date &&
              b.trackItemId === item.id &&
              slotStart < b.endMinute &&
              slotEnd > b.startMinute
          );
          if (alreadyCovered) continue;

          const fitsWindow = effWindows.some(
            (w) => w.startMinute <= slotStart && w.endMinute >= slotEnd
          );
          const overlapsExisting = hasOverlap(allBlocks, date, slotStart, slotEnd);

          if (!fitsWindow || overlapsExisting) {
            pushWarning({
              id: `warn_fixed_${date}_${slotStart}_${item.id}`,
              severity: 'warning',
              code: 'FIXED_CONFLICT',
              message: `تداخل یا نبود زمان آزاد برای برنامه ثابت: ${item.name}`,
              refId: item.id
            });
            continue;
          }

          placeBlock(
            date,
            slotStart,
            slot.durationMinutes,
            {
              sourceType: 'track',
              categoryId: item.categoryId,
              trackItemId: item.id,
              title: item.name,
              energy: item.energyRequired,
              reason: 'اسلات ثابت هفتگی'
            },
            item.id
          );
          recordTrackAllocation(week, item, date, slot.durationMinutes);
        }
      }
    }
  }

  // =========================================================================
  // PASS 2: Active Deadline Tasks (global across horizon)
  // =========================================================================
  const computeEligibleFreeMins = (task: DeadlineTask): number => {
    if (task.dueDate < startDate) return 0;
    let total = 0;
    for (const seg of freeSegments) {
      if (seg.date > task.dueDate) continue;
      if (getEnergyTier(task.energyRequired, seg.energy, task.energyRequired === 'deep') === null) {
        continue;
      }
      total += Math.max(0, seg.endMinute - seg.startMinute);
    }
    return total;
  };

  interface DeadlineEntry {
    task: DeadlineTask;
    remaining: number;
    isOverdue: boolean;
    pressure: number;
  }

  const deadlineEntries: DeadlineEntry[] = [];
  for (const task of state.deadlineTasks) {
    if (task.status !== 'active') continue;
    let pinnedPlanned = 0;
    for (const b of preservedBlocks) {
      if (b.deadlineTaskId === task.id && b.status === 'planned') {
        pinnedPlanned += Math.max(0, b.endMinute - b.startMinute);
      }
    }
    const remaining = Math.max(0, task.estimatedMinutes - task.completedMinutes - pinnedPlanned);
    if (remaining <= 0) continue;
    const isOverdue = task.dueDate < startDate;
    const eligibleMins = computeEligibleFreeMins(task);
    const pressure = remaining / Math.max(1, eligibleMins);
    deadlineEntries.push({ task, remaining, isOverdue, pressure });
  }

  deadlineEntries.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    if (Math.abs(a.pressure - b.pressure) > 1e-9) return b.pressure - a.pressure;
    const dCmp = cmpStr(a.task.dueDate, b.task.dueDate);
    if (dCmp !== 0) return dCmp;
    if (a.task.priority !== b.task.priority) return a.task.priority - b.task.priority;
    return cmpStr(a.task.id, b.task.id);
  });

  for (const entry of deadlineEntries) {
    const { task, isOverdue } = entry;
    let rem = entry.remaining;
    const eligibleDates = isOverdue
      ? horizonDates
      : horizonDates.filter((d) => d <= task.dueDate);
    const daysUsed = new Set<string>();

    if (isOverdue) {
      pushWarning({
        id: `warn_deadline_overdue_${task.id}`,
        severity: 'warning',
        code: 'DEADLINE_TIGHT',
        message: `ددلاین گذشته و در اولین زمان آزاد برنامه‌ریزی شد: ${task.title}`,
        refId: task.id
      });
    }

    while (rem > 0) {
      const minAcceptable = Math.max(1, Math.min(task.minSessionMinutes, rem));
      const maxChunk = Math.max(minAcceptable, Math.min(task.maxSessionMinutes, rem));
      const match = findBestSegment(
        eligibleDates,
        null,
        task.energyRequired,
        minAcceptable,
        true,
        daysUsed,
        true
      );
      if (!match) break;

      const { segment, usedDeepFallback } = match;
      const dur = Math.min(maxChunk, segment.endMinute - segment.startMinute);
      const week = weekByKey.get(getWeekKey(segment.date));

      if (usedDeepFallback && week) {
        pushWarning({
          id: `warn_energy_${week.weekKey}_${task.id}`,
          severity: 'warning',
          code: 'ENERGY_SHORTAGE',
          message: `اسلات عمیق کافی نبود؛ در اسلات متوسط قرار گرفت: ${task.title}`,
          refId: task.id
        });
      }

      const reason = isOverdue
        ? 'ددلاین گذشته • جبران فوری'
        : usedDeepFallback
          ? `ددلاین نزدیک • اسلات ${ENERGY_SHORT_FA[segment.energy]}`
          : 'ددلاین نزدیک';

      placeBlock(
        segment.date,
        segment.startMinute,
        dur,
        {
          sourceType: 'deadline',
          categoryId: task.categoryId,
          trackItemId: task.trackItemId,
          deadlineTaskId: task.id,
          title: task.title,
          energy: task.energyRequired,
          reason
        },
        task.id
      );

      if (week) {
        addCatMinutes(categoryScheduled, week.weekKey, task.categoryId, dur);
        if (task.trackItemId) {
          const linkedTrack = trackById.get(task.trackItemId);
          if (linkedTrack) {
            recordTrackAllocation(week, linkedTrack, segment.date, dur);
          }
        }
      }

      daysUsed.add(segment.date);
      rem -= dur;
    }

    if (rem > 0) {
      pushWarning({
        id: `warn_deadline_tight_${task.id}`,
        severity: 'warning',
        code: 'DEADLINE_TIGHT',
        message: `زمان آزاد کافی تا سررسید وجود ندارد: ${task.title}`,
        refId: task.id
      });
    }
  }

  // Helper to allocate one session for a track item in a week
  const tryAllocateTrackSession = (
    week: WeekBucket,
    item: TrackItem,
    reasonBase: string,
    capLimit?: number
  ): number => {
    const budget = trackBudgets.get(week.weekKey)?.get(item.id);
    if (!budget) return 0;
    const remaining = getTrackRemaining(week.weekKey, item);
    if (remaining <= 0) return 0;
    if (!canScheduleTrackMore(week, item)) return 0;

    const { minAcceptable, desired } = computeDesiredChunk(item, remaining, budget, capLimit);
    const allowedDays = getAllowedDaysSet(item);
    const candidateDates =
      item.cadence.type === 'daily'
        ? week.dates.filter((d) => !budget.daysUsed.has(d))
        : week.dates;
    if (candidateDates.length === 0) return 0;
    const match = findBestSegment(
      candidateDates,
      allowedDays,
      item.energyRequired,
      minAcceptable,
      item.cadence.type === 'daily' ? true : item.cadence.preferSpread,
      budget.daysUsed,
      true
    );
    if (!match) return 0;

    const { segment, usedDeepFallback } = match;
    const dur = Math.min(desired, segment.endMinute - segment.startMinute);

    if (usedDeepFallback) {
      pushWarning({
        id: `warn_energy_${week.weekKey}_${item.id}`,
        severity: 'warning',
        code: 'ENERGY_SHORTAGE',
        message: `اسلات عمیق کافی نبود؛ در اسلات متوسط قرار گرفت: ${item.name}`,
        refId: item.id
      });
    }

    const reason = `${reasonBase} • اسلات ${ENERGY_SHORT_FA[segment.energy]}`;
    placeBlock(
      segment.date,
      segment.startMinute,
      dur,
      {
        sourceType: 'track',
        categoryId: item.categoryId,
        trackItemId: item.id,
        title: item.name,
        energy: item.energyRequired,
        reason
      },
      item.id
    );
    recordTrackAllocation(week, item, segment.date, dur);
    return dur;
  };

  const canFitTrackInWeek = (week: WeekBucket, item: TrackItem): boolean => {
    const budget = trackBudgets.get(week.weekKey)?.get(item.id);
    if (!budget) return false;
    const remaining = getTrackRemaining(week.weekKey, item);
    if (remaining <= 0) return false;
    if (!canScheduleTrackMore(week, item)) return false;
    const minAcceptable = Math.max(1, Math.min(item.minSessionMinutes, remaining));
    const allowedDays = getAllowedDaysSet(item);
    const candidateDates =
      item.cadence.type === 'daily'
        ? week.dates.filter((d) => !budget.daysUsed.has(d))
        : week.dates;
    if (candidateDates.length === 0) return false;
    return (
      findBestSegment(
        candidateDates,
        allowedDays,
        item.energyRequired,
        minAcceptable,
        item.cadence.type === 'daily' ? true : item.cadence.preferSpread,
        budget.daysUsed,
        true
      ) !== null
    );
  };

  const compareTrackCandidates = (week: WeekBucket, a: TrackItem, b: TrackItem): number => {
    const ca = categoryById.get(a.categoryId)!;
    const cb = categoryById.get(b.categoryId)!;
    if (ca.priority !== cb.priority) return ca.priority - cb.priority;
    if (a.priority !== b.priority) return a.priority - b.priority;

    const ba = trackBudgets.get(week.weekKey)!.get(a.id)!;
    const bb = trackBudgets.get(week.weekKey)!.get(b.id)!;
    const ratioA = getTrackRemaining(week.weekKey, a) / Math.max(1, ba.effectiveTarget);
    const ratioB = getTrackRemaining(week.weekKey, b) / Math.max(1, bb.effectiveTarget);
    if (Math.abs(ratioA - ratioB) > 1e-9) return ratioB - ratioA;

    const gapA = getDaysSinceLastLog(lastLogDateByTrack, a.id, week.weekStartSat);
    const gapB = getDaysSinceLastLog(lastLogDateByTrack, b.id, week.weekStartSat);
    if (gapA !== gapB) return gapB - gapA;

    return cmpStr(a.id, b.id);
  };

  // =========================================================================
  // PASS 3, 4, 5: Per-week allocation
  // =========================================================================
  for (const week of weeks) {
    // Refresh monthly weekly quotas using actual scheduled minutes from earlier weeks
    const weekMonthInfo = getMonthRange(week.weekStartSat);
    for (const item of activeTracks) {
      const b = trackBudgets.get(week.weekKey)?.get(item.id);
      if (!b || !b.isMonthly) continue;
      const priorWeeksInMonth = Math.max(
        0,
        getMonthlyScheduled(weekMonthInfo.key, item.id) - b.scheduledThisWeekInOwnMonth
      );
      const monthlyRemaining = Math.max(
        0,
        item.targetMinutes +
          b.monthlyExtraCarry -
          b.monthlyLogged -
          b.monthlyDroppedOrPending -
          b.monthlyPriorPlannedBeforeStart -
          priorWeeksInMonth
      );
      const weeklyQuota = Math.ceil(monthlyRemaining / b.remainingWeeksInMonth);
      b.effectiveTarget = Math.max(0, b.loggedMinutes + b.pinnedPlannedMinutes + weeklyQuota);
    }

    // --- Pass 3: Category Minimum Budget Floors ---
    const rawFloors = new Map<string, number>();
    let sumRawFloors = 0;
    for (const cat of activeCategories) {
      if (cat.isOptional && !state.settings.fillOptionalTime) {
        rawFloors.set(cat.id, 0);
        continue;
      }
      const raw =
        cat.minBudgetMode === 'percent'
          ? Math.round((week.weekFreeMinutes * Math.max(0, cat.minBudgetValue)) / 100)
          : Math.max(0, Math.round(cat.minBudgetValue));
      rawFloors.set(cat.id, raw);
      sumRawFloors += raw;
    }

    const effectiveFloors = new Map<string, number>();
    if (sumRawFloors > week.weekFreeMinutes) {
      pushWarning({
        id: `warn_budget_${week.weekKey}`,
        severity: 'warning',
        code: 'BUDGET_OVERFLOW',
        message: 'جمع کف بودجه دسته‌ها از زمان آزاد هفته بیشتر است؛ بودجه‌ها به‌صورت نسبی مقیاس‌دهی شدند.'
      });
      for (const cat of activeCategories) {
        const raw = rawFloors.get(cat.id) ?? 0;
        const scaled = week.weekFreeMinutes > 0 ? Math.floor((raw * week.weekFreeMinutes) / sumRawFloors) : 0;
        effectiveFloors.set(cat.id, scaled);
      }
    } else {
      for (const cat of activeCategories) {
        effectiveFloors.set(cat.id, rawFloors.get(cat.id) ?? 0);
      }
    }

    for (const cat of activeCategories) {
      const floor = effectiveFloors.get(cat.id) ?? 0;
      if (floor <= 0) continue;

      while (getCatAccounted(week.weekKey, cat.id) < floor) {
        const floorNeed = floor - getCatAccounted(week.weekKey, cat.id);
        const candidates = activeTracks.filter((item) => {
          if (item.categoryId !== cat.id) return false;
          if (item.cadence.type === 'fixed_slots') return false;
          if (!state.settings.fillOptionalTime && item.isOptionalFiller) return false;
          return canFitTrackInWeek(week, item);
        });
        if (candidates.length === 0) break;

        candidates.sort((a, b) => compareTrackCandidates(week, a, b));
        const chosen = candidates[0];
        const allocated = tryAllocateTrackSession(
          week,
          chosen,
          `کف بودجه ${cat.name}`,
          floorNeed
        );
        if (allocated <= 0) break;
      }
    }

    // --- Pass 4: Remaining Non-Optional Track Targets ---
    while (true) {
      const candidates = activeTracks.filter((item) => {
        const cat = categoryById.get(item.categoryId)!;
        if (cat.isOptional || item.isOptionalFiller) return false;
        if (item.cadence.type === 'fixed_slots') return false;
        return canFitTrackInWeek(week, item);
      });
      if (candidates.length === 0) break;

      candidates.sort((a, b) => compareTrackCandidates(week, a, b));
      const chosen = candidates[0];
      const reasonBase = chosen.targetScope === 'monthly' ? 'پیشرفت هدف ماهانه' : 'تداوم هفتگی';
      const allocated = tryAllocateTrackSession(week, chosen, reasonBase);
      if (allocated <= 0) break;
    }

    // Emit TARGET_UNMET warnings for non-optional tracks that still fall noticeably short
    for (const item of activeTracks) {
      const cat = categoryById.get(item.categoryId)!;
      if (cat.isOptional || item.isOptionalFiller) continue;
      if (item.cadence.type === 'fixed_slots') continue;
      const rem = getTrackRemaining(week.weekKey, item);
      if (rem >= Math.min(15, item.minSessionMinutes)) {
        pushWarning({
          id: `warn_unmet_${week.weekKey}_${item.id}`,
          severity: 'info',
          code: 'TARGET_UNMET',
          message: `بخشی از هدف هفتگی در زمان آزاد جا نشد: ${item.name}`,
          refId: item.id
        });
      }
    }

    // --- Pass 5: Optional / Healthy Leisure Fillers ---
    if (state.settings.fillOptionalTime) {
      // Phase 5a: Satisfy remaining targets of optional / filler items
      while (true) {
        const candidates = activeTracks.filter((item) => {
          const cat = categoryById.get(item.categoryId)!;
          if (!cat.isOptional && !item.isOptionalFiller) return false;
          if (item.cadence.type === 'fixed_slots') return false;
          return canFitTrackInWeek(week, item);
        });
        if (candidates.length === 0) break;

        candidates.sort((a, b) => compareTrackCandidates(week, a, b));
        const chosen = candidates[0];
        const cat = categoryById.get(chosen.categoryId)!;
        const reasonBase = cat.isOptional ? 'تفریح سالم (زمان آزاد)' : 'زمان آزاد اختیاری';
        const allocated = tryAllocateTrackSession(week, chosen, reasonBase);
        if (allocated <= 0) break;
      }

      // Phase 5b: Gentle single extra filler cycle per isOptionalFiller item if free time remains
      const fillerItems = activeTracks.filter(
        (item) => item.isOptionalFiller && item.cadence.type !== 'fixed_slots'
      );
      const overflowGiven = new Set<string>();
      while (true) {
        let bestChoice: {
          item: TrackItem;
          segment: FreeSegment;
          usedDeepFallback: boolean;
          sessions: number;
        } | null = null;

        for (const item of fillerItems) {
          if (overflowGiven.has(item.id)) continue;
          const budget = trackBudgets.get(week.weekKey)?.get(item.id);
          if (!budget) continue;
          const allowedDays = getAllowedDaysSet(item);
          // Avoid stacking multiple filler sessions of the same item on the same day
          const eligibleDates = week.dates.filter((d) => !budget.daysUsed.has(d));
          if (eligibleDates.length === 0) continue;

          const match = findBestSegment(
            eligibleDates,
            allowedDays,
            item.energyRequired,
            item.minSessionMinutes,
            true,
            budget.daysUsed,
            true
          );
          if (!match) continue;

          if (
            !bestChoice ||
            budget.sessionsCount < bestChoice.sessions ||
            (budget.sessionsCount === bestChoice.sessions &&
              compareTrackCandidates(week, item, bestChoice.item) < 0)
          ) {
            bestChoice = {
              item,
              segment: match.segment,
              usedDeepFallback: match.usedDeepFallback,
              sessions: budget.sessionsCount
            };
          }
        }

        if (!bestChoice) break;
        const { item, segment, usedDeepFallback } = bestChoice;
        const dur = Math.min(item.maxSessionMinutes, segment.endMinute - segment.startMinute);
        if (usedDeepFallback) {
          pushWarning({
            id: `warn_energy_${week.weekKey}_${item.id}`,
            severity: 'warning',
            code: 'ENERGY_SHORTAGE',
            message: `اسلات عمیق کافی نبود؛ در اسلات متوسط قرار گرفت: ${item.name}`,
            refId: item.id
          });
        }
        placeBlock(
          segment.date,
          segment.startMinute,
          dur,
          {
            sourceType: 'track',
            categoryId: item.categoryId,
            trackItemId: item.id,
            title: item.name,
            energy: item.energyRequired,
            reason: 'تفریح سالم (زمان آزاد)'
          },
          item.id
        );
        recordTrackAllocation(week, item, segment.date, dur, true);
        overflowGiven.add(item.id);
      }
    }
  }

  const finalBlocks = sortBlocks(allBlocks);

  // Build summary
  let totalScheduledMinutes = 0;
  let deadlineScheduledMinutes = 0;
  const categoryMinutes: Record<string, number> = {};

  for (const b of finalBlocks) {
    if (b.status === 'skipped') continue;
    const dur = Math.max(0, b.endMinute - b.startMinute);
    totalScheduledMinutes += dur;
    if (b.sourceType === 'deadline') {
      deadlineScheduledMinutes += dur;
    }
    if (b.categoryId) {
      categoryMinutes[b.categoryId] = (categoryMinutes[b.categoryId] ?? 0) + dur;
    }
  }

  return {
    blocks: finalBlocks,
    warnings,
    summary: {
      startDate,
      endDate,
      totalFreeMinutes,
      totalScheduledMinutes,
      deadlineScheduledMinutes,
      categoryMinutes
    }
  };
}

export function replanFromDate(state: PlannerState, startDate: string): PlannerState {
  const pastBlocks = state.scheduledBlocks
    .filter((b) => b.date < startDate)
    .map((b) => ({ ...b }));
  const result = generateSchedule(state, { startDate });
  const merged = sortBlocks([...pastBlocks, ...result.blocks]);
  return {
    ...state,
    scheduledBlocks: merged,
    lastWarnings: result.warnings,
    updatedAt: new Date().toISOString()
  };
}
