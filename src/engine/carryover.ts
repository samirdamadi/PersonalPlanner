import type {
  CarryoverItem,
  Category,
  CheckInBlockDecision,
  DeadlineTask,
  PlannerState,
  ScheduledBlock,
  TimeLogEntry,
  TrackItem,
  UnplannedLogInput
} from '../types/domain';
import { addDays, getWeekKey, getWeekStartSat } from '../utils/date';
import { replanFromDate } from './scheduler';

function makeCarryoverKey(
  targetType: CarryoverItem['targetType'],
  refId: string,
  originPeriodKey: string
): string {
  return `${targetType}|${refId}|${originPeriodKey}`;
}

export function detectPendingCarryovers(state: PlannerState, today: string): CarryoverItem[] {
  const existingKeys = new Set<string>(
    state.carryoverItems.map((c) => makeCarryoverKey(c.targetType, c.refId, c.originPeriodKey))
  );
  const createdAt = `${today}T12:00:00.000Z`;
  const detected: CarryoverItem[] = [];

  const pushIfNew = (item: CarryoverItem): void => {
    const key = makeCarryoverKey(item.targetType, item.refId, item.originPeriodKey);
    if (existingKeys.has(key)) return;
    existingKeys.add(key);
    detected.push(item);
  };

  // 1. Overdue active DeadlineTasks
  const sortedDeadlines = [...state.deadlineTasks].sort((a, b) =>
    a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.id.localeCompare(b.id)
  );
  for (const task of sortedDeadlines) {
    if (task.status !== 'active') continue;
    if (task.dueDate >= today) continue;
    const shortfall = task.estimatedMinutes - task.completedMinutes;
    if (shortfall <= 0) continue;

    pushIfNew({
      id: `co_dl_${task.id}_${task.dueDate}`,
      targetType: 'deadline',
      refId: task.id,
      categoryId: task.categoryId,
      title: task.title,
      shortfallMinutes: shortfall,
      originDate: task.dueDate,
      originPeriodKey: task.dueDate,
      status: 'pending',
      createdAt
    });
  }

  // 2. Unmet weekly targets from the immediately preceding Sat–Fri week
  //    ONLY if the user actually has any logs or scheduled blocks in that week
  const currentWeekStart = getWeekStartSat(today);
  const prevWeekStart = addDays(currentWeekStart, -7);
  const prevWeekEnd = addDays(prevWeekStart, 6);
  const prevWeekKey = getWeekKey(prevWeekStart);

  const hasActivityInPrevWeek =
    state.timeLogs.some((l) => l.date >= prevWeekStart && l.date <= prevWeekEnd) ||
    state.scheduledBlocks.some((b) => b.date >= prevWeekStart && b.date <= prevWeekEnd);

  if (hasActivityInPrevWeek) {
    const catById = new Map<string, Category>();
    for (const c of state.categories) {
      catById.set(c.id, c);
    }

    const sortedTracks = [...state.trackItems].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    );

    for (const item of sortedTracks) {
      if (!item.active) continue;
      if (item.targetScope !== 'weekly') continue;
      if (item.isOptionalFiller) continue;
      const cat = catById.get(item.categoryId);
      if (!cat || cat.archived || cat.isOptional) continue;

      let logged = 0;
      for (const log of state.timeLogs) {
        if (
          log.trackItemId === item.id &&
          log.date >= prevWeekStart &&
          log.date <= prevWeekEnd &&
          log.actualMinutes > 0
        ) {
          logged += log.actualMinutes;
        }
      }

      const shortfall = item.targetMinutes - logged;
      if (shortfall >= 15) {
        pushIfNew({
          id: `co_tp_${item.id}_${prevWeekKey}`,
          targetType: 'track_period',
          refId: item.id,
          categoryId: item.categoryId,
          title: item.name,
          shortfallMinutes: shortfall,
          originDate: prevWeekEnd,
          originPeriodKey: prevWeekKey,
          status: 'pending',
          createdAt
        });
      }
    }
  }

  return detected;
}

function blockSignature(b: ScheduledBlock): string {
  return `${b.date}|${b.startMinute}|${b.endMinute}|${b.sourceType}|${b.trackItemId ?? ''}|${b.deadlineTaskId ?? ''}|${b.isPinned ? 1 : 0}|${b.status}`;
}

function computeReplanDiff(
  oldFuture: ScheduledBlock[],
  newFuture: ScheduledBlock[]
): { changedDays: number; addedBlocks: number; removedBlocks: number } {
  const oldSet = new Set(oldFuture.map(blockSignature));
  const newSet = new Set(newFuture.map(blockSignature));

  let addedBlocks = 0;
  for (const sig of newSet) {
    if (!oldSet.has(sig)) addedBlocks++;
  }

  let removedBlocks = 0;
  for (const sig of oldSet) {
    if (!newSet.has(sig)) removedBlocks++;
  }

  const oldByDay = new Map<string, string[]>();
  const newByDay = new Map<string, string[]>();
  const allDays = new Set<string>();

  for (const b of oldFuture) {
    allDays.add(b.date);
    const arr = oldByDay.get(b.date) ?? [];
    arr.push(blockSignature(b));
    oldByDay.set(b.date, arr);
  }

  for (const b of newFuture) {
    allDays.add(b.date);
    const arr = newByDay.get(b.date) ?? [];
    arr.push(blockSignature(b));
    newByDay.set(b.date, arr);
  }

  let changedDays = 0;
  for (const day of allDays) {
    const o = (oldByDay.get(day) ?? []).sort();
    const n = (newByDay.get(day) ?? []).sort();
    if (o.length !== n.length || o.some((val, idx) => val !== n[idx])) {
      changedDays++;
    }
  }

  return { changedDays, addedBlocks, removedBlocks };
}

export function applyCheckIn(
  state: PlannerState,
  date: string,
  decisions: CheckInBlockDecision[],
  unplannedLogs: UnplannedLogInput[]
): {
  nextState: PlannerState;
  newCarryoverPrompts: CarryoverItem[];
  replanDiff: { changedDays: number; addedBlocks: number; removedBlocks: number };
} {
  const nowIso = new Date().toISOString();
  const scheduledBlocks = state.scheduledBlocks.map((b) => ({ ...b }));
  const timeLogs = state.timeLogs.map((l) => ({ ...l }));
  const deadlineTasks: DeadlineTask[] = state.deadlineTasks.map((t) => ({ ...t }));
  const carryoverItems: CarryoverItem[] = state.carryoverItems.map((c) => ({ ...c }));

  const catById = new Map<string, Category>();
  for (const c of state.categories) {
    catById.set(c.id, c);
  }
  const itemById = new Map<string, TrackItem>();
  for (const item of state.trackItems) {
    itemById.set(item.id, item);
  }
  const deadlineIdxById = new Map<string, number>();
  deadlineTasks.forEach((t, idx) => deadlineIdxById.set(t.id, idx));

  const blockIdxById = new Map<string, number>();
  scheduledBlocks.forEach((b, idx) => blockIdxById.set(b.id, idx));

  const logIdxByBlockId = new Map<string, number>();
  timeLogs.forEach((l, idx) => {
    if (l.blockId) logIdxByBlockId.set(l.blockId, idx);
  });

  const adjustDeadlineCompleted = (deadlineTaskId: string | undefined, delta: number): void => {
    if (!deadlineTaskId || delta === 0) return;
    const idx = deadlineIdxById.get(deadlineTaskId);
    if (idx === undefined) return;
    deadlineTasks[idx].completedMinutes += delta;
  };

  const newCarryoverPrompts: CarryoverItem[] = [];

  for (const decision of decisions) {
    const bIdx = blockIdxById.get(decision.blockId);
    if (bIdx === undefined) continue;
    const block = scheduledBlocks[bIdx];
    if (block.date !== date) continue;

    const plannedMinutes = Math.max(0, block.endMinute - block.startMinute);
    const actualMinutes =
      decision.outcome === 'skipped' ? 0 : Math.max(0, Math.round(decision.actualMinutes));

    block.status = decision.outcome;

    // Upsert TimeLogEntry for this blockId without double-counting DeadlineTask.completedMinutes
    const existingLogIdx = logIdxByBlockId.get(block.id);
    if (existingLogIdx !== undefined) {
      const oldLog = timeLogs[existingLogIdx];
      adjustDeadlineCompleted(oldLog.deadlineTaskId, -oldLog.actualMinutes);
      timeLogs[existingLogIdx] = {
        ...oldLog,
        date,
        sourceType: block.sourceType,
        categoryId: block.categoryId,
        trackItemId: block.trackItemId,
        deadlineTaskId: block.deadlineTaskId,
        title: block.title,
        plannedMinutes,
        actualMinutes,
        outcome: decision.outcome,
        note: decision.note
      };
    } else {
      const newLog: TimeLogEntry = {
        id: `log_blk_${block.id}`,
        date,
        blockId: block.id,
        sourceType: block.sourceType,
        categoryId: block.categoryId,
        trackItemId: block.trackItemId,
        deadlineTaskId: block.deadlineTaskId,
        title: block.title,
        plannedMinutes,
        actualMinutes,
        outcome: decision.outcome,
        note: decision.note,
        createdAt: nowIso
      };
      logIdxByBlockId.set(block.id, timeLogs.length);
      timeLogs.push(newLog);
    }

    adjustDeadlineCompleted(block.deadlineTaskId, actualMinutes);

    // Replace any existing missed_block carryover for this blockId (idempotent re-submission)
    for (let i = carryoverItems.length - 1; i >= 0; i--) {
      if (
        carryoverItems[i].targetType === 'missed_block' &&
        carryoverItems[i].originPeriodKey === block.id
      ) {
        carryoverItems.splice(i, 1);
      }
    }

    const shortfall = Math.max(0, plannedMinutes - actualMinutes);
    if (shortfall > 0) {
      const item = block.trackItemId ? itemById.get(block.trackItemId) : undefined;
      const cat = block.categoryId ? catById.get(block.categoryId) : undefined;
      const isOptional = Boolean(item?.isOptionalFiller || cat?.isOptional);
      const refId =
        block.sourceType === 'deadline'
          ? (block.deadlineTaskId ?? block.id)
          : (block.trackItemId ?? block.id);

      if (decision.carryoverAction === 'carry_over') {
        carryoverItems.push({
          id: `co_blk_${block.id}`,
          targetType: 'missed_block',
          refId,
          categoryId: block.categoryId,
          title: block.title,
          shortfallMinutes: shortfall,
          originDate: date,
          originPeriodKey: block.id,
          status: 'carry_over',
          carriedMinutes: Math.max(0, Math.round(decision.carriedMinutes ?? shortfall)),
          createdAt: nowIso,
          resolvedAt: nowIso
        });
      } else if (decision.carryoverAction === 'drop') {
        carryoverItems.push({
          id: `co_blk_${block.id}`,
          targetType: 'missed_block',
          refId,
          categoryId: block.categoryId,
          title: block.title,
          shortfallMinutes: shortfall,
          originDate: date,
          originPeriodKey: block.id,
          status: 'drop',
          carriedMinutes: 0,
          createdAt: nowIso,
          resolvedAt: nowIso
        });
      } else if (
        decision.carryoverAction === 'ask_later' ||
        (!decision.carryoverAction && shortfall >= 15 && !isOptional)
      ) {
        const promptItem: CarryoverItem = {
          id: `co_blk_${block.id}`,
          targetType: 'missed_block',
          refId,
          categoryId: block.categoryId,
          title: block.title,
          shortfallMinutes: shortfall,
          originDate: date,
          originPeriodKey: block.id,
          status: 'pending',
          createdAt: nowIso
        };
        carryoverItems.push(promptItem);
        newCarryoverPrompts.push(promptItem);
      }
    }
  }

  // Append unplanned activity logs
  let unplannedSeq = timeLogs.filter((l) => l.date === date && l.outcome === 'unplanned').length;
  for (const input of unplannedLogs) {
    const actualMinutes = Math.max(0, Math.round(input.actualMinutes));
    if (actualMinutes <= 0) continue;
    unplannedSeq++;
    const log: TimeLogEntry = {
      id: `log_unp_${date}_${unplannedSeq}`,
      date,
      sourceType: input.sourceType,
      categoryId: input.categoryId,
      trackItemId: input.trackItemId,
      deadlineTaskId: input.deadlineTaskId,
      title: input.title,
      plannedMinutes: 0,
      actualMinutes,
      outcome: 'unplanned',
      note: input.note,
      createdAt: nowIso
    };
    timeLogs.push(log);
    adjustDeadlineCompleted(input.deadlineTaskId, actualMinutes);
  }

  // Normalize DeadlineTask completion status
  for (const task of deadlineTasks) {
    task.completedMinutes = Math.max(0, task.completedMinutes);
    if (task.completedMinutes >= task.estimatedMinutes && task.status === 'active') {
      task.status = 'completed';
      task.completedAt = nowIso;
    } else if (task.completedMinutes < task.estimatedMinutes && task.status === 'completed') {
      task.status = 'active';
      task.completedAt = undefined;
    }
  }

  const intermediateState: PlannerState = {
    ...state,
    scheduledBlocks,
    timeLogs,
    deadlineTasks,
    carryoverItems,
    updatedAt: nowIso
  };

  const replanStartDate = addDays(date, 1);
  const oldFutureBlocks = state.scheduledBlocks.filter((b) => b.date >= replanStartDate);
  const nextState = replanFromDate(intermediateState, replanStartDate);
  const newFutureBlocks = nextState.scheduledBlocks.filter((b) => b.date >= replanStartDate);
  const replanDiff = computeReplanDiff(oldFutureBlocks, newFutureBlocks);

  return {
    nextState,
    newCarryoverPrompts,
    replanDiff
  };
}

export function resolveCarryoverItem(
  state: PlannerState,
  carryoverId: string,
  decision: { action: 'carry_over' | 'drop'; carriedMinutes?: number; newDueDate?: string },
  today: string
): PlannerState {
  const targetIdx = state.carryoverItems.findIndex((c) => c.id === carryoverId);
  if (targetIdx === -1) return state;

  const nowIso = new Date().toISOString();
  const carryoverItems = state.carryoverItems.map((c) => ({ ...c }));
  const item = carryoverItems[targetIdx];

  item.status = decision.action;
  item.carriedMinutes =
    decision.action === 'carry_over'
      ? Math.max(0, Math.round(decision.carriedMinutes ?? item.shortfallMinutes))
      : 0;
  item.newDueDate =
    decision.action === 'carry_over' && decision.newDueDate ? decision.newDueDate : undefined;
  item.resolvedAt = nowIso;

  let deadlineTasks = state.deadlineTasks;
  if (item.targetType === 'deadline') {
    deadlineTasks = state.deadlineTasks.map((t) => {
      if (t.id !== item.refId) return { ...t };
      if (decision.action === 'carry_over' && decision.newDueDate) {
        return { ...t, dueDate: decision.newDueDate };
      }
      if (decision.action === 'drop') {
        return { ...t, status: 'dropped' as const };
      }
      return { ...t };
    });
  }

  const updatedState: PlannerState = {
    ...state,
    carryoverItems,
    deadlineTasks,
    updatedAt: nowIso
  };

  return replanFromDate(updatedState, today);
}
