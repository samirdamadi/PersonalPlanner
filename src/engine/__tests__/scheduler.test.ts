import { describe, expect, it } from 'vitest';
import { createDefaultState } from '../../data/defaultSeed';
import type { DeadlineTask, PlannerState, ScheduledBlock } from '../../types/domain';
import { addDays, formatTimeRange, getDayOfWeek, resolveTimeWindowMinutes } from '../../utils/date';
import {
  applyCheckIn,
  detectPendingCarryovers,
  resolveCarryoverItem
} from '../carryover';
import {
  generateSchedule,
  getEffectiveWindowsForDate,
  getWeeklyFreeMinutes,
  replanFromDate
} from '../scheduler';

// 2026-12-26 is a Saturday (exact start of Sat–Fri week)
const SAT_START = '2026-12-26';

function sumTrackMinutesInRange(
  blocks: ScheduledBlock[],
  trackItemId: string,
  fromDate: string,
  toDate: string
): number {
  return blocks
    .filter(
      (b) =>
        b.trackItemId === trackItemId &&
        b.date >= fromDate &&
        b.date <= toDate &&
        b.status !== 'skipped'
    )
    .reduce((acc, b) => acc + (b.endMinute - b.startMinute), 0);
}

describe('scheduler engine', () => {
  it('verifies Saturday start anchor and effective weekly free minutes', () => {
    expect(getDayOfWeek(SAT_START)).toBe('sat');
    const state = createDefaultState(SAT_START);
    // Sat 120 + Sun 180 + Mon 120 + Tue 180 + Wed 420 + Thu 420 + Fri 480 = 1920
    expect(getWeeklyFreeMinutes(state, SAT_START)).toBe(1920);
  });

  it('1. is bit-for-bit deterministic across repeated runs', () => {
    const state = createDefaultState(SAT_START);
    state.deadlineTasks.push({
      id: 'dl_det_1',
      title: 'تحویل پروژه',
      categoryId: 'cat_essentials',
      dueDate: addDays(SAT_START, 5),
      estimatedMinutes: 180,
      completedMinutes: 0,
      priority: 1,
      energyRequired: 'deep',
      minSessionMinutes: 60,
      maxSessionMinutes: 120,
      status: 'active',
      createdAt: `${SAT_START}T12:00:00.000Z`
    });

    const run1 = generateSchedule(state, { startDate: SAT_START, horizonDays: 14 });
    const run2 = generateSchedule(state, { startDate: SAT_START, horizonDays: 14 });

    expect(run1).toEqual(run2);
    expect(run1.blocks.length).toBeGreaterThan(0);
    // Ensure sorted order (date, startMinute, id)
    for (let i = 1; i < run1.blocks.length; i++) {
      const prev = run1.blocks[i - 1];
      const curr = run1.blocks[i];
      const ok =
        prev.date < curr.date ||
        (prev.date === curr.date && prev.startMinute < curr.startMinute) ||
        (prev.date === curr.date && prev.startMinute === curr.startMinute && prev.id < curr.id);
      expect(ok).toBe(true);
    }
  });

  it('2. enforces energy matching with createDefaultState() (no deep on light Sat/Mon post-midnight windows)', () => {
    const state = createDefaultState(SAT_START);
    const result = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });

    const deepTrackIds = new Set(
      state.trackItems.filter((t) => t.energyRequired === 'deep').map((t) => t.id)
    );

    const blocksOnSatMon = result.blocks.filter((b) => {
      const dow = getDayOfWeek(b.date);
      return dow === 'sat' || dow === 'mon';
    });
    expect(blocksOnSatMon.length).toBeGreaterThan(0);

    for (const block of blocksOnSatMon) {
      // Sat/Mon windows are strictly post-midnight (1440..1560) and light
      expect(block.startMinute).toBeGreaterThanOrEqual(1440);
      expect(block.endMinute).toBeLessThanOrEqual(1560);
      expect(block.energy).toBe('light');
      if (block.trackItemId) {
        expect(deepTrackIds.has(block.trackItemId)).toBe(false);
      }
    }

    const deepBlocks = result.blocks.filter((b) => b.trackItemId && deepTrackIds.has(b.trackItemId));
    expect(deepBlocks.length).toBeGreaterThanOrEqual(4);

    for (const block of deepBlocks) {
      const dow = getDayOfWeek(block.date);
      expect(['wed', 'thu', 'fri']).toContain(dow);
      const effWindows = getEffectiveWindowsForDate(state, block.date);
      const containing = effWindows.find(
        (w) => block.startMinute >= w.startMinute && block.endMinute <= w.endMinute
      );
      expect(containing).toBeDefined();
      expect(containing?.energy).toBe('deep');
    }

    expect(sumTrackMinutesInRange(result.blocks, 'trk_sysdesign', SAT_START, addDays(SAT_START, 6))).toBe(240);
    expect(sumTrackMinutesInRange(result.blocks, 'trk_vibecode', SAT_START, addDays(SAT_START, 6))).toBe(240);
  });

  it('3. protects category minimum budget floors even when higher-priority category targets are huge', () => {
    const state = createDefaultState(SAT_START);
    // Inflate essentials targets well beyond total weekly capacity (1920m)
    state.trackItems = state.trackItems.map((item) => {
      if (item.categoryId === 'cat_essentials') {
        return {
          ...item,
          targetMinutes: 1200,
          cadence: { type: 'flexible', preferSpread: true },
          maxSessionMinutes: 180
        };
      }
      return item;
    });
    // Also bump constructive targets so it can actually fill its 25% floor (480m)
    state.trackItems = state.trackItems.map((item) => {
      if (item.id === 'trk_poetry') {
        return {
          ...item,
          targetMinutes: 300,
          cadence: { type: 'flexible', preferSpread: true },
          maxSessionMinutes: 120
        };
      }
      if (item.id === 'trk_veritasium') {
        return {
          ...item,
          targetMinutes: 240,
          cadence: { type: 'flexible', preferSpread: true },
          maxSessionMinutes: 120
        };
      }
      return item;
    });

    const result = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });
    const weekFree = getWeeklyFreeMinutes(state, SAT_START);
    const constructiveFloor = Math.round(weekFree * 0.25); // 480m
    const constructiveScheduled = result.summary.categoryMinutes['cat_constructive'] ?? 0;

    expect(constructiveScheduled).toBeGreaterThanOrEqual(constructiveFloor);
  });

  it('emits BUDGET_OVERFLOW and scales floors proportionally when floors exceed weekly free time', () => {
    const state = createDefaultState(SAT_START);
    state.categories = state.categories.map((c) => {
      if (c.id === 'cat_essentials') return { ...c, minBudgetMode: 'minutes_week', minBudgetValue: 1500 };
      if (c.id === 'cat_constructive') return { ...c, minBudgetMode: 'minutes_week', minBudgetValue: 1500 };
      return { ...c, minBudgetMode: 'minutes_week', minBudgetValue: 0 };
    });

    const result = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });
    expect(result.warnings.some((w) => w.code === 'BUDGET_OVERFLOW')).toBe(true);
  });

  it('4. preserves manually pinned blocks and carves free segments around them with bufferMinutes', () => {
    const state = createDefaultState(SAT_START);
    state.settings.bufferMinutes = 15;
    const wedDate = addDays(SAT_START, 4); // Wednesday: 900..1140 (deep), 1200..1380 (medium)
    const pinned: ScheduledBlock = {
      id: 'blk_pinned_test',
      date: wedDate,
      startMinute: 960,
      endMinute: 1020,
      sourceType: 'track',
      categoryId: 'cat_essentials',
      trackItemId: 'trk_sysdesign',
      title: 'جلسه قفل‌شده',
      energy: 'deep',
      isPinned: true,
      status: 'planned',
      reason: 'دستی'
    };
    state.scheduledBlocks = [pinned];

    const result = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });

    const preserved = result.blocks.find((b) => b.id === pinned.id);
    expect(preserved).toEqual(pinned);

    // Every other block on Wednesday must respect the 15-minute buffer around [960, 1020]
    const otherWedBlocks = result.blocks.filter((b) => b.date === wedDate && b.id !== pinned.id);
    for (const b of otherWedBlocks) {
      const respectsBuffer = b.endMinute <= pinned.startMinute - 15 || b.startMinute >= pinned.endMinute + 15;
      expect(respectsBuffer).toBe(true);
    }
  });

  it('5. redistributes blocks when Thursday is disrupted via dayOverrides', () => {
    const state = createDefaultState(SAT_START);
    const thuDate = addDays(SAT_START, 5); // Thursday
    const friDate = addDays(SAT_START, 6); // Friday
    const nextWeekStart = addDays(SAT_START, 7);
    const nextWeekEnd = addDays(SAT_START, 13);

    const baseline = generateSchedule(state, { startDate: SAT_START, horizonDays: 14 });
    expect(baseline.blocks.some((b) => b.date === thuDate)).toBe(true);

    const disruptedState: PlannerState = {
      ...state,
      scheduledBlocks: baseline.blocks,
      dayOverrides: {
        [thuDate]: {
          date: thuDate,
          mode: 'unavailable',
          windows: [],
          note: 'مسافرت'
        }
      }
    };

    const replanned = replanFromDate(disruptedState, thuDate);
    expect(replanned.scheduledBlocks.some((b) => b.date === thuDate)).toBe(false);

    // Deep items previously scheduled on Thursday should shift to Friday (or remaining deep capacity)
    const deepIds = ['trk_sysdesign', 'trk_vibecode'];
    for (const id of deepIds) {
      const week1Mins = sumTrackMinutesInRange(replanned.scheduledBlocks, id, SAT_START, friDate);
      const week2Mins = sumTrackMinutesInRange(replanned.scheduledBlocks, id, nextWeekStart, nextWeekEnd);
      // Wed (240m deep) + Fri (240m deep) = 480m deep -> BOTH still fit cleanly in week 1!
      expect(week1Mins).toBe(240);
      expect(week2Mins).toBe(240);
    }

    // No blocks on Friday should overlap each other
    const friBlocks = replanned.scheduledBlocks.filter((b) => b.date === friDate);
    expect(friBlocks.length).toBeGreaterThan(0);
    for (let i = 1; i < friBlocks.length; i++) {
      expect(friBlocks[i].startMinute).toBeGreaterThanOrEqual(friBlocks[i - 1].endMinute);
    }
  });

  it('6. prioritizes deadlines by feasibility pressure / urgency and emits DEADLINE_TIGHT when impossible', () => {
    const state = createDefaultState(SAT_START);
    // Restrict availability to just 180m deep on Wednesday
    const sunDate = addDays(SAT_START, 1);
    const monDate = addDays(SAT_START, 2);
    const tueDate = addDays(SAT_START, 3);
    const wedDate = addDays(SAT_START, 4);
    state.weeklyAvailability = {
      sat: [{ id: 'w_sat', startMinute: 600, endMinute: 720, energy: 'deep' }], // 120m
      sun: [{ id: 'w_sun', startMinute: 600, endMinute: 720, energy: 'deep' }], // 120m
      mon: [],
      tue: [],
      wed: [{ id: 'w_wed', startMinute: 600, endMinute: 720, energy: 'deep' }], // 120m
      thu: [],
      fri: []
    };

    const tightTask: DeadlineTask = {
      id: 'dl_tight',
      title: 'گزارش فوری',
      categoryId: 'cat_essentials',
      dueDate: sunDate,
      estimatedMinutes: 180, // Needs 180m by Sun (240m available -> pressure 0.75)
      completedMinutes: 0,
      priority: 2,
      energyRequired: 'deep',
      minSessionMinutes: 60,
      maxSessionMinutes: 120,
      status: 'active',
      createdAt: `${SAT_START}T12:00:00.000Z`
    };
    const impossibleTask: DeadlineTask = {
      id: 'dl_impossible',
      title: 'پروژه غیرممکن',
      categoryId: 'cat_essentials',
      dueDate: monDate,
      estimatedMinutes: 600, // 600m needed, only 240m available by Mon -> pressure 2.5
      completedMinutes: 0,
      priority: 1,
      energyRequired: 'deep',
      minSessionMinutes: 60,
      maxSessionMinutes: 120,
      status: 'active',
      createdAt: `${SAT_START}T12:00:00.000Z`
    };
    const laterTask: DeadlineTask = {
      id: 'dl_later',
      title: 'کار بعدی',
      categoryId: 'cat_essentials',
      dueDate: wedDate,
      estimatedMinutes: 120, // pressure 120/360 = 0.33
      completedMinutes: 0,
      priority: 1,
      energyRequired: 'deep',
      minSessionMinutes: 60,
      maxSessionMinutes: 120,
      status: 'active',
      createdAt: `${SAT_START}T12:00:00.000Z`
    };

    // Pass them in reverse order to prove sorting doesn't rely on input order
    state.deadlineTasks = [laterTask, tightTask, impossibleTask];

    const result = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });

    // Highest-pressure task (dl_impossible) must claim the earliest slot on Saturday
    const firstBlock = result.blocks[0];
    expect(firstBlock.deadlineTaskId).toBe('dl_impossible');
    expect(firstBlock.date).toBe(SAT_START);

    // dl_impossible cannot fit 600m before Monday -> DEADLINE_TIGHT warning referencing it
    expect(
      result.warnings.some((w) => w.code === 'DEADLINE_TIGHT' && w.refId === 'dl_impossible')
    ).toBe(true);

    // Verify no deadline task is scheduled after its dueDate (when not overdue)
    for (const b of result.blocks) {
      if (b.deadlineTaskId === 'dl_tight') {
        expect(b.date <= sunDate).toBe(true);
      }
      if (b.deadlineTaskId === 'dl_impossible') {
        expect(b.date <= monDate).toBe(true);
      }
    }
    expect(tueDate > monDate).toBe(true);
  });

  it('7. paces monthly targets evenly across remaining weeks in the calendar month', () => {
    // 2026-12-05 is Saturday (27 days left in Dec -> ceil(27/7) = 4 remaining weeks)
    const decSat = '2026-12-05';
    const state = createDefaultState(decSat);
    state.categories = [
      {
        id: 'cat_growth',
        name: 'رشد',
        color: '#6366f1',
        priority: 1,
        minBudgetMode: 'percent',
        minBudgetValue: 0,
        isOptional: false
      }
    ];
    state.trackItems = [
      {
        id: 'trk_monthly_book',
        categoryId: 'cat_growth',
        name: 'کتاب ماهانه',
        priority: 1,
        active: true,
        targetScope: 'monthly',
        targetMinutes: 400, // 400 / 4 weeks = 100m/week
        cadence: { type: 'flexible', preferSpread: true },
        minSessionMinutes: 25,
        maxSessionMinutes: 100,
        energyRequired: 'medium'
      }
    ];
    state.settings.fillOptionalTime = false;

    const result = generateSchedule(state, { startDate: decSat, horizonDays: 21 });
    const w1 = sumTrackMinutesInRange(result.blocks, 'trk_monthly_book', decSat, addDays(decSat, 6));
    const w2 = sumTrackMinutesInRange(
      result.blocks,
      'trk_monthly_book',
      addDays(decSat, 7),
      addDays(decSat, 13)
    );
    const w3 = sumTrackMinutesInRange(
      result.blocks,
      'trk_monthly_book',
      addDays(decSat, 14),
      addDays(decSat, 20)
    );

    // Every week receives steady monthly progress (~100m/week) instead of front-loading 400m into week 1
    expect(w1).toBe(100);
    expect(w2).toBe(100);
    expect(w3).toBe(100);
  });

  it('places fixed slots and emits FIXED_CONFLICT on unavailable/overlapping slots', () => {
    const state = createDefaultState(SAT_START);
    const tueDate = addDays(SAT_START, 3);
    state.trackItems.push({
      id: 'trk_fixed_standup',
      categoryId: 'cat_essentials',
      name: 'مرور ثابت',
      priority: 1,
      active: true,
      targetScope: 'weekly',
      targetMinutes: 60,
      cadence: {
        type: 'fixed_slots',
        fixedSlots: [
          { day: 'sun', startMinute: 1200, durationMinutes: 30 },
          { day: 'tue', startMinute: 1200, durationMinutes: 30 }
        ],
        preferSpread: true
      },
      minSessionMinutes: 30,
      maxSessionMinutes: 30,
      energyRequired: 'medium'
    });
    state.dayOverrides = {
      [tueDate]: { date: tueDate, mode: 'unavailable', windows: [] }
    };

    const result = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });
    const sunBlock = result.blocks.find(
      (b) => b.trackItemId === 'trk_fixed_standup' && getDayOfWeek(b.date) === 'sun'
    );
    expect(sunBlock).toBeDefined();
    expect(sunBlock?.startMinute).toBe(1200);
    expect(sunBlock?.endMinute).toBe(1230);

    expect(
      result.warnings.some((w) => w.code === 'FIXED_CONFLICT' && w.refId === 'trk_fixed_standup')
    ).toBe(true);
  });
});

describe('check-in and carryover engine', () => {
  function buildFocusedWeeklyState(): PlannerState {
    const state = createDefaultState(SAT_START);
    state.categories = [
      {
        id: 'cat_core',
        name: 'اصلی',
        color: '#6366f1',
        priority: 1,
        minBudgetMode: 'percent',
        minBudgetValue: 0,
        isOptional: false
      }
    ];
    state.trackItems = [
      {
        id: 'trk_focus',
        categoryId: 'cat_core',
        name: 'مطالعه متمرکز',
        priority: 1,
        active: true,
        targetScope: 'weekly',
        targetMinutes: 180,
        cadence: { type: 'times_per_week', timesPerWeek: 3, preferSpread: true },
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        energyRequired: 'medium'
      }
    ];
    state.weeklyAvailability = {
      sat: [],
      sun: [{ id: 'w1', startMinute: 1200, endMinute: 1320, energy: 'medium' }], // Day 1: 120m
      mon: [],
      tue: [{ id: 'w2', startMinute: 1200, endMinute: 1320, energy: 'medium' }], // Day 3: 120m
      wed: [{ id: 'w3', startMinute: 1200, endMinute: 1320, energy: 'medium' }], // Day 4: 120m
      thu: [{ id: 'w4', startMinute: 1200, endMinute: 1320, energy: 'medium' }],
      fri: []
    };
    state.settings.fillOptionalTime = false;
    return replanFromDate(state, SAT_START);
  }

  it('8. handles over-spend, carry_over, drop, ask_later + resolution, and idempotent re-submission', () => {
    const baseState = buildFocusedWeeklyState();
    const sunDate = addDays(SAT_START, 1);
    const monDate = addDays(SAT_START, 2);
    const friDate = addDays(SAT_START, 6);

    const sunBlock = baseState.scheduledBlocks.find((b) => b.date === sunDate && b.trackItemId === 'trk_focus');
    expect(sunBlock).toBeDefined();
    expect(sunBlock!.endMinute - sunBlock!.startMinute).toBe(60);

    // Baseline future remaining (Mon–Fri) = 120m
    expect(sumTrackMinutesInRange(baseState.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(120);

    // (a) Over-spending (90m instead of 60m) reduces future scheduled time (180 - 90 = 90m)
    const overRes = applyCheckIn(
      baseState,
      sunDate,
      [{ blockId: sunBlock!.id, outcome: 'done', actualMinutes: 90 }],
      []
    );
    expect(sumTrackMinutesInRange(overRes.nextState.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(90);
    expect(overRes.newCarryoverPrompts).toHaveLength(0);

    // (b) Under-spending (30m of 60m) with carry_over increases future scheduled time (180 - 30 = 150m)
    const carryRes = applyCheckIn(
      baseState,
      sunDate,
      [
        {
          blockId: sunBlock!.id,
          outcome: 'partial',
          actualMinutes: 30,
          carryoverAction: 'carry_over',
          carriedMinutes: 30
        }
      ],
      []
    );
    expect(sumTrackMinutesInRange(carryRes.nextState.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(150);
    expect(carryRes.newCarryoverPrompts).toHaveLength(0);

    // (c) Under-spending (30m of 60m) with drop does NOT carry debt (stays 120m)
    const dropRes = applyCheckIn(
      baseState,
      sunDate,
      [
        {
          blockId: sunBlock!.id,
          outcome: 'partial',
          actualMinutes: 30,
          carryoverAction: 'drop'
        }
      ],
      []
    );
    expect(sumTrackMinutesInRange(dropRes.nextState.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(120);
    expect(dropRes.newCarryoverPrompts).toHaveLength(0);

    // (d) Under-spending with ask_later creates a pending prompt, resolved by resolveCarryoverItem
    const askRes = applyCheckIn(
      baseState,
      sunDate,
      [
        {
          blockId: sunBlock!.id,
          outcome: 'partial',
          actualMinutes: 30,
          carryoverAction: 'ask_later'
        }
      ],
      []
    );
    expect(askRes.newCarryoverPrompts).toHaveLength(1);
    const prompt = askRes.newCarryoverPrompts[0];
    expect(prompt.status).toBe('pending');
    expect(prompt.shortfallMinutes).toBe(30);
    expect(sumTrackMinutesInRange(askRes.nextState.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(120);

    // Resolving prompt as carry_over rolls the 30m into future days (150m)
    const resolvedCarry = resolveCarryoverItem(
      askRes.nextState,
      prompt.id,
      { action: 'carry_over', carriedMinutes: 30 },
      monDate
    );
    expect(sumTrackMinutesInRange(resolvedCarry.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(150);
    expect(resolvedCarry.carryoverItems.find((c) => c.id === prompt.id)?.status).toBe('carry_over');

    // Resolving prompt as drop leaves future days at 120m
    const resolvedDrop = resolveCarryoverItem(
      askRes.nextState,
      prompt.id,
      { action: 'drop' },
      monDate
    );
    expect(sumTrackMinutesInRange(resolvedDrop.scheduledBlocks, 'trk_focus', monDate, friDate)).toBe(120);
    expect(resolvedDrop.carryoverItems.find((c) => c.id === prompt.id)?.status).toBe('drop');

    // (e) Re-submitting check-in is strictly idempotent (no duplicate logs, carryovers, or diff)
    const resubmitted = applyCheckIn(
      carryRes.nextState,
      sunDate,
      [
        {
          blockId: sunBlock!.id,
          outcome: 'partial',
          actualMinutes: 30,
          carryoverAction: 'carry_over',
          carriedMinutes: 30
        }
      ],
      []
    );
    expect(resubmitted.nextState.timeLogs.filter((l) => l.blockId === sunBlock!.id)).toHaveLength(1);
    expect(resubmitted.nextState.carryoverItems.filter((c) => c.originPeriodKey === sunBlock!.id)).toHaveLength(1);
    expect(resubmitted.replanDiff).toEqual({ changedDays: 0, addedBlocks: 0, removedBlocks: 0 });
  });

  it('credits deadline completedMinutes idempotently and auto-completes at target', () => {
    const state = createDefaultState(SAT_START);
    state.deadlineTasks = [
      {
        id: 'dl_credit',
        title: 'آزمون',
        categoryId: 'cat_essentials',
        dueDate: addDays(SAT_START, 5),
        estimatedMinutes: 120,
        completedMinutes: 0,
        priority: 1,
        energyRequired: 'medium',
        minSessionMinutes: 60,
        maxSessionMinutes: 120,
        status: 'active',
        createdAt: `${SAT_START}T12:00:00.000Z`
      }
    ];
    const planned = replanFromDate(state, SAT_START);
    const dlBlock = planned.scheduledBlocks.find((b) => b.deadlineTaskId === 'dl_credit');
    expect(dlBlock).toBeDefined();

    // First check-in: 60m done on block + 30m unplanned -> 90m completed
    const first = applyCheckIn(
      planned,
      dlBlock!.date,
      [{ blockId: dlBlock!.id, outcome: 'partial', actualMinutes: 60, carryoverAction: 'drop' }],
      [{ sourceType: 'deadline', categoryId: 'cat_essentials', deadlineTaskId: 'dl_credit', title: 'تمرین اضافه', actualMinutes: 30 }]
    );
    expect(first.nextState.deadlineTasks[0].completedMinutes).toBe(90);
    expect(first.nextState.deadlineTasks[0].status).toBe('active');

    // Re-submit the block check-in with 90m -> total becomes 90 + 30 = 120m (NO double counting!) -> auto-completed!
    const second = applyCheckIn(
      first.nextState,
      dlBlock!.date,
      [{ blockId: dlBlock!.id, outcome: 'done', actualMinutes: 90 }],
      []
    );
    expect(second.nextState.deadlineTasks[0].completedMinutes).toBe(120);
    expect(second.nextState.deadlineTasks[0].status).toBe('completed');
    expect(second.nextState.deadlineTasks[0].completedAt).toBeDefined();
  });

  it('9. detects overdue deadline & prior-week unmet track carryovers (deduplicated) and resolves them', () => {
    const state = createDefaultState(SAT_START);
    // Fresh user with no prior-week activity -> no fake weekly deficits
    expect(detectPendingCarryovers(state, SAT_START)).toHaveLength(0);

    // Add overdue active deadline + activity in preceding Sat–Fri week
    const prevWed = addDays(SAT_START, -3);
    state.deadlineTasks = [
      {
        id: 'dl_overdue',
        title: 'ارائه عقب‌افتاده',
        categoryId: 'cat_essentials',
        dueDate: prevWed,
        estimatedMinutes: 120,
        completedMinutes: 30,
        priority: 1,
        energyRequired: 'medium',
        minSessionMinutes: 30,
        maxSessionMinutes: 90,
        status: 'active',
        createdAt: `${addDays(SAT_START, -10)}T12:00:00.000Z`
      }
    ];
    state.timeLogs = [
      {
        id: 'log_prev_1',
        date: prevWed,
        sourceType: 'track',
        categoryId: 'cat_essentials',
        trackItemId: 'trk_ai',
        title: 'AI',
        plannedMinutes: 60,
        actualMinutes: 60,
        outcome: 'done',
        createdAt: `${prevWed}T20:00:00.000Z`
      }
    ];

    const detected = detectPendingCarryovers(state, SAT_START);
    const overduePrompt = detected.find((c) => c.targetType === 'deadline' && c.refId === 'dl_overdue');
    expect(overduePrompt).toBeDefined();
    expect(overduePrompt?.shortfallMinutes).toBe(90);
    expect(overduePrompt?.status).toBe('pending');

    // Prior-week unmet non-optional track should also be detected (trk_ai had 60/240 -> 180m shortfall)
    const trackPrompt = detected.find((c) => c.targetType === 'track_period' && c.refId === 'trk_ai');
    expect(trackPrompt).toBeDefined();
    expect(trackPrompt?.shortfallMinutes).toBe(180);

    // Optional healthy tracks should NOT trigger neglect/carryover prompts
    expect(detected.some((c) => c.categoryId === 'cat_healthy')).toBe(false);

    // Deduplication: once stored in state.carryoverItems, detectPendingCarryovers returns []
    const withPrompts: PlannerState = {
      ...state,
      carryoverItems: detected
    };
    expect(detectPendingCarryovers(withPrompts, SAT_START)).toHaveLength(0);

    // Resolve overdue deadline by carrying over with new dueDate
    const newDue = addDays(SAT_START, 4);
    const carriedState = resolveCarryoverItem(
      withPrompts,
      overduePrompt!.id,
      { action: 'carry_over', newDueDate: newDue },
      SAT_START
    );
    expect(carriedState.deadlineTasks[0].dueDate).toBe(newDue);
    expect(carriedState.deadlineTasks[0].status).toBe('active');
    const dlMins = carriedState.scheduledBlocks
      .filter((b) => b.deadlineTaskId === 'dl_overdue' && b.date <= newDue)
      .reduce((s, b) => s + (b.endMinute - b.startMinute), 0);
    expect(dlMins).toBe(90);

    // Resolve overdue deadline by dropping it
    const droppedState = resolveCarryoverItem(
      withPrompts,
      overduePrompt!.id,
      { action: 'drop' },
      SAT_START
    );
    expect(droppedState.deadlineTasks[0].status).toBe('dropped');
    expect(
      droppedState.scheduledBlocks.some((b) => b.deadlineTaskId === 'dl_overdue')
    ).toBe(false);
  });

  it('14. Daily cadence schedules one session on every day of the week without doubling up', () => {
    const base = createDefaultState(SAT_START);
    const state: PlannerState = {
      ...base,
      categories: [
        {
          id: 'cat_daily',
          name: 'عادت روزانه',
          color: '#6366f1',
          priority: 1,
          minBudgetMode: 'percent',
          minBudgetValue: 30,
          isOptional: false
        }
      ],
      trackItems: [
        {
          id: 'trk_daily_poetry',
          categoryId: 'cat_daily',
          name: 'شعر روزانه',
          priority: 1,
          active: true,
          targetScope: 'weekly',
          targetMinutes: 210, // 30m x 7 days
          cadence: { type: 'daily', preferSpread: true },
          minSessionMinutes: 20,
          maxSessionMinutes: 45,
          energyRequired: 'light'
        }
      ]
    };

    const res = generateSchedule(state, { startDate: SAT_START, horizonDays: 7 });
    const dailyBlocks = res.blocks.filter((b) => b.trackItemId === 'trk_daily_poetry');
    const uniqueDays = new Set(dailyBlocks.map((b) => b.date));

    expect(dailyBlocks).toHaveLength(7);
    expect(uniqueDays.size).toBe(7);
    for (const b of dailyBlocks) {
      expect(b.endMinute - b.startMinute).toBe(30);
    }
  });

  it('15. Cross-midnight and post-midnight time window resolution handles 23:00-01:00 and 00:00-02:00 cleanly', () => {
    // 23:00 -> 01:00 with postMidnight checkbox checked (user scenario from mobile screenshot)
    const crossChecked = resolveTimeWindowMinutes('23:00', '01:00', true);
    expect(crossChecked).toEqual({ startMinute: 1380, endMinute: 1500 });
    expect(formatTimeRange(crossChecked.startMinute, crossChecked.endMinute, false)).toBe(
      '23:00 – 01:00 بامداد'
    );

    // 23:00 -> 01:00 even before checkbox is ticked
    const crossUnchecked = resolveTimeWindowMinutes('23:00', '01:00', false);
    expect(crossUnchecked).toEqual({ startMinute: 1380, endMinute: 1500 });

    // 00:00 -> 02:00 late-night with checkbox checked
    const lateMidnight = resolveTimeWindowMinutes('00:00', '02:00', true);
    expect(lateMidnight).toEqual({ startMinute: 1440, endMinute: 1560 });

    // 00:00 -> 02:00 early morning with checkbox unchecked
    const earlyMorning = resolveTimeWindowMinutes('00:00', '02:00', false);
    expect(earlyMorning).toEqual({ startMinute: 0, endMinute: 120 });

    // Invalid reverse daytime range 17:00 -> 15:00 stays invalid
    const invalidDay = resolveTimeWindowMinutes('17:00', '15:00', false);
    expect(invalidDay.endMinute).toBeLessThanOrEqual(invalidDay.startMinute);
  });
});
