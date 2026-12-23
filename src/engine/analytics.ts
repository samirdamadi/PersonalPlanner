import type { Category, PlannerState, TrackItem } from '../types/domain';
import { diffDays, getDateRange } from '../utils/date';

export type ItemReportFlag = 'over_invested' | 'on_track' | 'under_target' | 'neglected' | 'optional';

export interface CategoryReportRow {
  categoryId: string;
  name: string;
  color: string;
  isOptional: boolean;
  plannedMinutes: number;
  actualMinutes: number;
  actualSharePercent: number;
  minFloorPercent: number;
  minFloorMinutes: number;
  meetsFloor: boolean;
  varianceMinutes: number;
}

export interface ItemReportRow {
  trackItemId: string;
  categoryId: string;
  categoryName: string;
  color: string;
  name: string;
  isOptional: boolean;
  targetScope: 'weekly' | 'monthly';
  proRatedTargetMinutes: number;
  plannedMinutes: number;
  actualMinutes: number;
  completionPercent: number;
  varianceMinutes: number;
  sessionsCount: number;
  lastLoggedDate: string | null;
  daysSinceLastLog: number | null;
  statusFlag: ItemReportFlag;
}

export interface DailyTrendPoint {
  date: string;
  plannedMinutes: number;
  actualMinutes: number;
  byCategory: Record<string, number>;
}

export interface CompletedDeadlineRow {
  id: string;
  title: string;
  categoryId?: string;
  dueDate: string;
  completedAt: string;
  estimatedMinutes: number;
  completedMinutes: number;
  onTime: boolean;
}

export interface AnalyticsReport {
  fromDate: string;
  toDate: string;
  rangeDays: number;
  totalPlannedMinutes: number;
  totalActualMinutes: number;
  adherencePercent: number;
  completedDeadlinesCount: number;
  continuityPercent: number;
  categoryRows: CategoryReportRow[];
  itemRows: ItemReportRow[];
  overInvestedItems: ItemReportRow[];
  neglectedItems: ItemReportRow[];
  dailySeries: DailyTrendPoint[];
  completedDeadlines: CompletedDeadlineRow[];
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function resolveItemFlag(
  item: TrackItem,
  isOptional: boolean,
  proRatedTargetMinutes: number,
  actualMinutes: number,
  completionPercent: number
): ItemReportFlag {
  if (isOptional) {
    const optionalOverInvested =
      proRatedTargetMinutes > 0 &&
      actualMinutes > proRatedTargetMinutes * 1.5 &&
      actualMinutes >= 60;
    return optionalOverInvested ? 'over_invested' : 'optional';
  }

  const overInvested =
    proRatedTargetMinutes > 0 &&
    actualMinutes > proRatedTargetMinutes * 1.2 &&
    actualMinutes - proRatedTargetMinutes >= 30;
  if (overInvested) {
    return 'over_invested';
  }

  if (proRatedTargetMinutes === 0) {
    return 'on_track';
  }

  if (item.active && (actualMinutes === 0 || completionPercent < 55)) {
    return 'neglected';
  }

  if (completionPercent >= 80) {
    return 'on_track';
  }

  return 'under_target';
}

export function computeAnalyticsReport(
  state: PlannerState,
  fromDate: string,
  toDate: string
): AnalyticsReport {
  const dates = getDateRange(fromDate, toDate);
  const rangeDays = dates.length;

  const categoryById = new Map<string, Category>();
  for (const cat of state.categories) {
    categoryById.set(cat.id, cat);
  }

  const trackById = new Map<string, TrackItem>();
  for (const item of state.trackItems) {
    trackById.set(item.id, item);
  }

  const resolveCategoryId = (
    categoryId: string | undefined,
    trackItemId: string | undefined
  ): string | undefined => {
    if (categoryId) return categoryId;
    if (trackItemId) return trackById.get(trackItemId)?.categoryId;
    return undefined;
  };

  const dailyMap = new Map<string, DailyTrendPoint>();
  for (const date of dates) {
    dailyMap.set(date, {
      date,
      plannedMinutes: 0,
      actualMinutes: 0,
      byCategory: {}
    });
  }

  const logsInRange = state.timeLogs.filter(
    (log) => log.date >= fromDate && log.date <= toDate
  );
  const blocksInRange = state.scheduledBlocks.filter(
    (block) => block.date >= fromDate && block.date <= toDate
  );

  // Track last logged date across ALL logs up to toDate (including before fromDate).
  const lastLogDateByTrack = new Map<string, string>();
  if (rangeDays > 0) {
    for (const log of state.timeLogs) {
      if (!log.trackItemId || log.actualMinutes <= 0 || log.date > toDate) {
        continue;
      }
      const prev = lastLogDateByTrack.get(log.trackItemId);
      if (!prev || log.date > prev) {
        lastLogDateByTrack.set(log.trackItemId, log.date);
      }
    }
  }

  const categoryPlanned = new Map<string, number>();
  const categoryActual = new Map<string, number>();
  const itemPlanned = new Map<string, number>();
  const itemActual = new Map<string, number>();
  const itemSessions = new Map<string, number>();

  const loggedBlockIds = new Set<string>();
  const countedPlannedBlockIds = new Set<string>();

  let totalPlannedMinutes = 0;
  let totalActualMinutes = 0;

  const addPlanned = (
    date: string,
    minutes: number,
    categoryId: string | undefined,
    trackItemId: string | undefined
  ): void => {
    const safeMinutes = Math.max(0, minutes);
    if (safeMinutes === 0) return;

    totalPlannedMinutes += safeMinutes;

    const point = dailyMap.get(date);
    if (point) {
      point.plannedMinutes += safeMinutes;
    }

    if (categoryId) {
      categoryPlanned.set(categoryId, (categoryPlanned.get(categoryId) ?? 0) + safeMinutes);
    }
    if (trackItemId) {
      itemPlanned.set(trackItemId, (itemPlanned.get(trackItemId) ?? 0) + safeMinutes);
    }
  };

  const addActual = (
    date: string,
    minutes: number,
    categoryId: string | undefined,
    trackItemId: string | undefined
  ): void => {
    const safeMinutes = Math.max(0, minutes);
    if (safeMinutes === 0) return;

    totalActualMinutes += safeMinutes;

    const point = dailyMap.get(date);
    if (point) {
      point.actualMinutes += safeMinutes;
      if (categoryId) {
        point.byCategory[categoryId] = (point.byCategory[categoryId] ?? 0) + safeMinutes;
      }
    }

    if (categoryId) {
      categoryActual.set(categoryId, (categoryActual.get(categoryId) ?? 0) + safeMinutes);
    }
    if (trackItemId) {
      itemActual.set(trackItemId, (itemActual.get(trackItemId) ?? 0) + safeMinutes);
      itemSessions.set(trackItemId, (itemSessions.get(trackItemId) ?? 0) + 1);
    }
  };

  for (const log of logsInRange) {
    const catId = resolveCategoryId(log.categoryId, log.trackItemId);
    addActual(log.date, log.actualMinutes, catId, log.trackItemId);

    if (log.blockId) {
      loggedBlockIds.add(log.blockId);
      if (!countedPlannedBlockIds.has(log.blockId)) {
        countedPlannedBlockIds.add(log.blockId);
        addPlanned(log.date, log.plannedMinutes, catId, log.trackItemId);
      }
    } else {
      addPlanned(log.date, log.plannedMinutes, catId, log.trackItemId);
    }
  }

  for (const block of blocksInRange) {
    if (loggedBlockIds.has(block.id)) {
      continue;
    }
    const catId = resolveCategoryId(block.categoryId, block.trackItemId);
    const duration = Math.max(0, block.endMinute - block.startMinute);
    addPlanned(block.date, duration, catId, block.trackItemId);
  }

  const adherencePercent =
    totalPlannedMinutes > 0
      ? Math.round((totalActualMinutes / totalPlannedMinutes) * 100)
      : totalActualMinutes > 0
        ? 100
        : 0;

  const baseForFloor = totalActualMinutes > 0 ? totalActualMinutes : totalPlannedMinutes;

  const categoryRows: CategoryReportRow[] = state.categories
    .filter(
      (cat) =>
        !cat.archived ||
        (categoryPlanned.get(cat.id) ?? 0) > 0 ||
        (categoryActual.get(cat.id) ?? 0) > 0
    )
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .map((cat) => {
      const plannedMinutes = Math.round(categoryPlanned.get(cat.id) ?? 0);
      const actualMinutes = Math.round(categoryActual.get(cat.id) ?? 0);
      const actualSharePercent =
        totalActualMinutes > 0 ? roundOneDecimal((actualMinutes / totalActualMinutes) * 100) : 0;

      let minFloorPercent: number;
      let minFloorMinutes: number;
      let meetsFloor: boolean;

      if (cat.minBudgetMode === 'percent') {
        minFloorPercent = cat.minBudgetValue;
        minFloorMinutes = Math.round((baseForFloor * cat.minBudgetValue) / 100);
        meetsFloor =
          totalActualMinutes > 0
            ? actualMinutes * 100 >= totalActualMinutes * cat.minBudgetValue
            : minFloorPercent === 0;
      } else {
        minFloorMinutes = Math.round(cat.minBudgetValue * (rangeDays / 7));
        minFloorPercent =
          baseForFloor > 0 ? roundOneDecimal((minFloorMinutes / baseForFloor) * 100) : 0;
        meetsFloor = actualMinutes >= minFloorMinutes;
      }

      return {
        categoryId: cat.id,
        name: cat.name,
        color: cat.color,
        isOptional: cat.isOptional,
        plannedMinutes,
        actualMinutes,
        actualSharePercent,
        minFloorPercent,
        minFloorMinutes,
        meetsFloor,
        varianceMinutes: actualMinutes - minFloorMinutes
      };
    });

  const itemRows: ItemReportRow[] = state.trackItems
    .filter(
      (item) =>
        item.active ||
        (itemPlanned.get(item.id) ?? 0) > 0 ||
        (itemActual.get(item.id) ?? 0) > 0
    )
    .sort((a, b) => {
      const catA = categoryById.get(a.categoryId);
      const catB = categoryById.get(b.categoryId);
      const catPriorityDiff = (catA?.priority ?? 999) - (catB?.priority ?? 999);
      if (catPriorityDiff !== 0) return catPriorityDiff;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.id.localeCompare(b.id);
    })
    .map((item) => {
      const category = categoryById.get(item.categoryId);
      const isOptional = Boolean(item.isOptionalFiller || category?.isOptional);
      const proRatedTargetMinutes =
        rangeDays === 0
          ? 0
          : item.targetScope === 'weekly'
            ? Math.round(item.targetMinutes * (rangeDays / 7))
            : Math.round(item.targetMinutes * (rangeDays / 30));

      const plannedMinutes = Math.round(itemPlanned.get(item.id) ?? 0);
      const actualMinutes = Math.round(itemActual.get(item.id) ?? 0);
      const completionPercent =
        proRatedTargetMinutes > 0
          ? Math.round((actualMinutes / proRatedTargetMinutes) * 100)
          : actualMinutes > 0
            ? 100
            : 0;

      const lastLoggedDate = lastLogDateByTrack.get(item.id) ?? null;
      const daysSinceLastLog = lastLoggedDate ? diffDays(lastLoggedDate, toDate) : null;
      const statusFlag = resolveItemFlag(
        item,
        isOptional,
        proRatedTargetMinutes,
        actualMinutes,
        completionPercent
      );

      return {
        trackItemId: item.id,
        categoryId: item.categoryId,
        categoryName: category?.name ?? 'بدون دسته',
        color: category?.color ?? '#64748b',
        name: item.name,
        isOptional,
        targetScope: item.targetScope,
        proRatedTargetMinutes,
        plannedMinutes,
        actualMinutes,
        completionPercent,
        varianceMinutes: actualMinutes - proRatedTargetMinutes,
        sessionsCount: itemSessions.get(item.id) ?? 0,
        lastLoggedDate,
        daysSinceLastLog,
        statusFlag
      };
    });

  const overInvestedItems = itemRows
    .filter((row) => row.statusFlag === 'over_invested')
    .sort(
      (a, b) =>
        b.varianceMinutes - a.varianceMinutes || a.trackItemId.localeCompare(b.trackItemId)
    );

  const neglectedItems = itemRows
    .filter((row) => row.statusFlag === 'neglected')
    .sort((a, b) => {
      const zeroDiff = (a.actualMinutes === 0 ? 0 : 1) - (b.actualMinutes === 0 ? 0 : 1);
      if (zeroDiff !== 0) return zeroDiff;
      const deficitA = a.proRatedTargetMinutes - a.actualMinutes;
      const deficitB = b.proRatedTargetMinutes - b.actualMinutes;
      if (deficitA !== deficitB) return deficitB - deficitA;
      return a.trackItemId.localeCompare(b.trackItemId);
    });

  const eligibleContinuityItems = itemRows.filter(
    (row) => !row.isOptional && row.proRatedTargetMinutes > 0 && trackById.get(row.trackItemId)?.active
  );
  const continuityPercent =
    eligibleContinuityItems.length > 0
      ? Math.round(
          (eligibleContinuityItems.filter((row) => row.statusFlag !== 'neglected').length /
            eligibleContinuityItems.length) *
            100
        )
      : 100;

  const completedDeadlines: CompletedDeadlineRow[] = state.deadlineTasks
    .filter((task) => {
      if (task.status !== 'completed' || !task.completedAt) return false;
      const completedDate = task.completedAt.slice(0, 10);
      return completedDate >= fromDate && completedDate <= toDate;
    })
    .map((task) => {
      const completedAt = task.completedAt as string;
      const completedDate = completedAt.slice(0, 10);
      return {
        id: task.id,
        title: task.title,
        categoryId: task.categoryId,
        dueDate: task.dueDate,
        completedAt,
        estimatedMinutes: task.estimatedMinutes,
        completedMinutes: task.completedMinutes,
        onTime: completedDate <= task.dueDate
      };
    })
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt) || a.id.localeCompare(b.id));

  const dailySeries = dates.map(
    (date) =>
      dailyMap.get(date) ?? {
        date,
        plannedMinutes: 0,
        actualMinutes: 0,
        byCategory: {}
      }
  );

  return {
    fromDate,
    toDate,
    rangeDays,
    totalPlannedMinutes: Math.round(totalPlannedMinutes),
    totalActualMinutes: Math.round(totalActualMinutes),
    adherencePercent,
    completedDeadlinesCount: completedDeadlines.length,
    continuityPercent,
    categoryRows,
    itemRows,
    overInvestedItems,
    neglectedItems,
    dailySeries,
    completedDeadlines
  };
}
