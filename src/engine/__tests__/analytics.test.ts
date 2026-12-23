import { describe, expect, it } from 'vitest';
import { createDefaultState } from '../../data/defaultSeed';
import type { DeadlineTask, PlannerState, ScheduledBlock, TimeLogEntry } from '../../types/domain';
import { computeAnalyticsReport } from '../analytics';

function makeLog(overrides: Partial<TimeLogEntry> & Pick<TimeLogEntry, 'id' | 'date'>): TimeLogEntry {
  return {
    sourceType: 'track',
    categoryId: 'cat_essentials',
    trackItemId: 'trk_ai',
    title: 'مطالعه AI',
    plannedMinutes: 60,
    actualMinutes: 60,
    outcome: 'done',
    createdAt: `${overrides.date}T18:00:00.000Z`,
    ...overrides
  };
}

function makeBlock(
  overrides: Partial<ScheduledBlock> & Pick<ScheduledBlock, 'id' | 'date' | 'startMinute' | 'endMinute'>
): ScheduledBlock {
  return {
    sourceType: 'track',
    categoryId: 'cat_essentials',
    trackItemId: 'trk_ai',
    title: 'مطالعه AI',
    energy: 'medium',
    isPinned: false,
    status: 'planned',
    reason: 'برنامه هفتگی',
    ...overrides
  };
}

describe('computeAnalyticsReport', () => {
  it('filters by date range, avoids double-counting logged blocks, and aggregates dailySeries', () => {
    const state: PlannerState = createDefaultState('2026-04-01');
    state.scheduledBlocks = [
      // Linked to a check-in log (log.plannedMinutes=45 should override block's 60m)
      makeBlock({ id: 'blk_1', date: '2026-04-01', startMinute: 600, endMinute: 660 }),
      // Unlogged block inside range (adds 90m planned)
      makeBlock({
        id: 'blk_2',
        date: '2026-04-02',
        startMinute: 600,
        endMinute: 690,
        trackItemId: 'trk_sysdesign',
        title: 'سیستم دیزاین'
      }),
      // Outside range (must be ignored)
      makeBlock({ id: 'blk_out', date: '2026-03-31', startMinute: 600, endMinute: 720 })
    ];

    state.timeLogs = [
      // Before range: must NOT count in actuals, but IS tracked for lastLoggedDate / daysSinceLastLog
      makeLog({
        id: 'log_old',
        date: '2026-03-26',
        trackItemId: 'trk_sysdesign',
        plannedMinutes: 60,
        actualMinutes: 60
      }),
      // Linked to blk_1
      makeLog({
        id: 'log_1',
        date: '2026-04-01',
        blockId: 'blk_1',
        trackItemId: 'trk_ai',
        plannedMinutes: 45,
        actualMinutes: 50
      }),
      // Unplanned log on same day in constructive category
      makeLog({
        id: 'log_2',
        date: '2026-04-01',
        categoryId: 'cat_constructive',
        trackItemId: 'trk_poetry',
        title: 'شعر کلاسیک',
        plannedMinutes: 0,
        actualMinutes: 30,
        outcome: 'unplanned'
      }),
      // Skipped log (0 actual -> must not count as session or lastLoggedDate)
      makeLog({
        id: 'log_skip',
        date: '2026-04-03',
        trackItemId: 'trk_vibecode',
        plannedMinutes: 60,
        actualMinutes: 0,
        outcome: 'skipped'
      }),
      // After toDate (must be completely excluded, even from lastLoggedDate)
      makeLog({
        id: 'log_future',
        date: '2026-04-10',
        trackItemId: 'trk_vibecode',
        plannedMinutes: 60,
        actualMinutes: 60
      })
    ];

    const report = computeAnalyticsReport(state, '2026-04-01', '2026-04-07');

    expect(report.rangeDays).toBe(7);
    // Planned: log_1 (45) + blk_2 (90) + log_skip (0, no blockId but 60 plannedMinutes) = 195
    expect(report.totalPlannedMinutes).toBe(195);
    // Actual: log_1 (50) + log_2 (30) = 80
    expect(report.totalActualMinutes).toBe(80);
    expect(report.adherencePercent).toBe(Math.round((80 / 195) * 100));

    expect(report.dailySeries).toHaveLength(7);
    expect(report.dailySeries[0]).toEqual({
      date: '2026-04-01',
      plannedMinutes: 45,
      actualMinutes: 80,
      byCategory: {
        cat_essentials: 50,
        cat_constructive: 30
      }
    });
    expect(report.dailySeries[1]).toEqual({
      date: '2026-04-02',
      plannedMinutes: 90,
      actualMinutes: 0,
      byCategory: {}
    });
    expect(report.dailySeries[6].date).toBe('2026-04-07');

    const sysDesign = report.itemRows.find((r) => r.trackItemId === 'trk_sysdesign');
    expect(sysDesign?.lastLoggedDate).toBe('2026-03-26');
    expect(sysDesign?.daysSinceLastLog).toBe(12);
    expect(sysDesign?.sessionsCount).toBe(0);

    const vibeCode = report.itemRows.find((r) => r.trackItemId === 'trk_vibecode');
    expect(vibeCode?.lastLoggedDate).toBeNull();
    expect(vibeCode?.daysSinceLastLog).toBeNull();
    expect(vibeCode?.sessionsCount).toBe(0);
  });

  it('detects over-invested non-optional and optional items using exact thresholds', () => {
    const state = createDefaultState('2026-04-01');
    // trk_twitter weekly target = 120m. 210m > 144m (1.2x) and surplus 90 >= 30 -> over_invested
    // trk_poetry weekly target = 120m. 145m > 144m (1.2x) but surplus 25 < 30 -> on_track (NOT over_invested!)
    // trk_music (optional) weekly target = 90m. 150m > 135m (1.5x) and >= 60 -> over_invested
    // trk_friends (optional) weekly target = 120m. 0m -> optional (NOT neglected!)
    // Also test a tiny optional track: target 20m, actual 50m -> 50 > 30 but < 60 -> optional
    state.trackItems.push({
      id: 'trk_tiny_opt',
      categoryId: 'cat_healthy',
      name: 'استراحت کوتاه',
      priority: 4,
      active: true,
      targetScope: 'weekly',
      targetMinutes: 20,
      cadence: { type: 'flexible', preferSpread: false },
      minSessionMinutes: 10,
      maxSessionMinutes: 30,
      energyRequired: 'light',
      isOptionalFiller: true
    });

    state.timeLogs = [
      makeLog({
        id: 'l1',
        date: '2026-04-01',
        trackItemId: 'trk_twitter',
        title: 'توییتر',
        plannedMinutes: 120,
        actualMinutes: 210
      }),
      makeLog({
        id: 'l2',
        date: '2026-04-02',
        categoryId: 'cat_constructive',
        trackItemId: 'trk_poetry',
        title: 'شعر',
        plannedMinutes: 120,
        actualMinutes: 145
      }),
      makeLog({
        id: 'l3',
        date: '2026-04-03',
        categoryId: 'cat_healthy',
        trackItemId: 'trk_music',
        title: 'موسیقی',
        plannedMinutes: 60,
        actualMinutes: 150
      }),
      makeLog({
        id: 'l4',
        date: '2026-04-04',
        categoryId: 'cat_healthy',
        trackItemId: 'trk_tiny_opt',
        title: 'استراحت کوتاه',
        plannedMinutes: 20,
        actualMinutes: 50
      })
    ];

    const report = computeAnalyticsReport(state, '2026-04-01', '2026-04-07');

    const twitter = report.itemRows.find((r) => r.trackItemId === 'trk_twitter');
    const poetry = report.itemRows.find((r) => r.trackItemId === 'trk_poetry');
    const music = report.itemRows.find((r) => r.trackItemId === 'trk_music');
    const friends = report.itemRows.find((r) => r.trackItemId === 'trk_friends');
    const tinyOpt = report.itemRows.find((r) => r.trackItemId === 'trk_tiny_opt');

    expect(twitter?.statusFlag).toBe('over_invested');
    expect(twitter?.varianceMinutes).toBe(90);
    expect(poetry?.statusFlag).toBe('on_track');
    expect(music?.statusFlag).toBe('over_invested');
    expect(music?.varianceMinutes).toBe(60);
    expect(friends?.statusFlag).toBe('optional');
    expect(tinyOpt?.statusFlag).toBe('optional');

    expect(report.overInvestedItems.map((i) => i.trackItemId)).toEqual(['trk_twitter', 'trk_music']);
  });

  it('sorts neglected items (zero-logged first, then largest deficit), checks under_target, and computes continuity', () => {
    const state = createDefaultState('2026-04-01');
    // Keep 4 non-optional items for clear assertion
    state.trackItems = [
      {
        id: 'trk_a_zero_small',
        categoryId: 'cat_essentials',
        name: 'آیتم الف',
        priority: 1,
        active: true,
        targetScope: 'weekly',
        targetMinutes: 100,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        energyRequired: 'medium'
      },
      {
        id: 'trk_b_zero_big',
        categoryId: 'cat_essentials',
        name: 'آیتم ب',
        priority: 2,
        active: true,
        targetScope: 'weekly',
        targetMinutes: 240,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 60,
        maxSessionMinutes: 120,
        energyRequired: 'deep'
      },
      {
        id: 'trk_c_partial_neglected',
        categoryId: 'cat_essentials',
        name: 'آیتم ج',
        priority: 3,
        active: true,
        targetScope: 'weekly',
        targetMinutes: 200,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        energyRequired: 'medium'
      },
      {
        id: 'trk_d_under_target',
        categoryId: 'cat_essentials',
        name: 'آیتم د',
        priority: 4,
        active: true,
        targetScope: 'weekly',
        targetMinutes: 100,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        energyRequired: 'light'
      },
      {
        id: 'trk_e_inactive',
        categoryId: 'cat_essentials',
        name: 'آیتم غیرفعال',
        priority: 5,
        active: false,
        targetScope: 'weekly',
        targetMinutes: 100,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        energyRequired: 'light'
      }
    ];

    state.timeLogs = [
      makeLog({ id: 'l_c', date: '2026-04-02', trackItemId: 'trk_c_partial_neglected', actualMinutes: 60 }), // 30% -> neglected
      makeLog({ id: 'l_d', date: '2026-04-03', trackItemId: 'trk_d_under_target', actualMinutes: 60 }) // 60% -> under_target
    ];

    const report = computeAnalyticsReport(state, '2026-04-01', '2026-04-07');

    expect(report.neglectedItems.map((i) => i.trackItemId)).toEqual([
      'trk_b_zero_big',
      'trk_a_zero_small',
      'trk_c_partial_neglected'
    ]);
    expect(report.itemRows.find((r) => r.trackItemId === 'trk_d_under_target')?.statusFlag).toBe(
      'under_target'
    );
    expect(report.itemRows.find((r) => r.trackItemId === 'trk_e_inactive')).toBeUndefined();
    // 1 of 4 active eligible items is not neglected => 25%
    expect(report.continuityPercent).toBe(25);
  });

  it('pro-rates monthly targets and evaluates both percent and minutes_week category floors', () => {
    const state = createDefaultState('2026-04-01');
    state.categories = [
      {
        id: 'cat_pct',
        name: 'درصدی',
        color: '#6366f1',
        priority: 1,
        minBudgetMode: 'percent',
        minBudgetValue: 60,
        isOptional: false
      },
      {
        id: 'cat_mins',
        name: 'دقیقه‌ای',
        color: '#10b981',
        priority: 2,
        minBudgetMode: 'minutes_week',
        minBudgetValue: 150,
        isOptional: false
      }
    ];
    state.trackItems = [
      {
        id: 'trk_monthly_movie',
        categoryId: 'cat_pct',
        name: 'هدف ماهانه',
        priority: 1,
        active: true,
        targetScope: 'monthly',
        targetMinutes: 300,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 60,
        maxSessionMinutes: 120,
        energyRequired: 'medium'
      },
      {
        id: 'trk_weekly_sport',
        categoryId: 'cat_mins',
        name: 'ورزش',
        priority: 1,
        active: true,
        targetScope: 'weekly',
        targetMinutes: 150,
        cadence: { type: 'flexible', preferSpread: false },
        minSessionMinutes: 30,
        maxSessionMinutes: 90,
        energyRequired: 'medium'
      }
    ];

    // 14-day range:
    // - monthly target 300 -> Math.round(300 * 14 / 30) = 140
    // - weekly target 150 -> 300
    // - minutes_week floor 150 -> 300
    // Actuals: cat_pct = 200, cat_mins = 320 => total = 520
    // cat_pct share = 200/520 = 38.5% < 60% -> meetsFloor: false
    // cat_mins actual 320 >= 300 -> meetsFloor: true, variance: +20
    state.timeLogs = [
      makeLog({
        id: 'm1',
        date: '2026-04-02',
        categoryId: 'cat_pct',
        trackItemId: 'trk_monthly_movie',
        plannedMinutes: 200,
        actualMinutes: 200
      }),
      makeLog({
        id: 'm2',
        date: '2026-04-08',
        categoryId: 'cat_mins',
        trackItemId: 'trk_weekly_sport',
        plannedMinutes: 300,
        actualMinutes: 320
      })
    ];

    const report = computeAnalyticsReport(state, '2026-04-01', '2026-04-14');
    expect(report.rangeDays).toBe(14);

    const monthlyItem = report.itemRows.find((r) => r.trackItemId === 'trk_monthly_movie');
    expect(monthlyItem?.proRatedTargetMinutes).toBe(140);
    expect(monthlyItem?.statusFlag).toBe('over_invested'); // 200 > 168 and +60 >= 30

    const pctRow = report.categoryRows.find((c) => c.categoryId === 'cat_pct');
    expect(pctRow?.actualSharePercent).toBe(38.5);
    expect(pctRow?.minFloorPercent).toBe(60);
    expect(pctRow?.minFloorMinutes).toBe(312);
    expect(pctRow?.meetsFloor).toBe(false);
    expect(pctRow?.varianceMinutes).toBe(-112);

    const minsRow = report.categoryRows.find((c) => c.categoryId === 'cat_mins');
    expect(minsRow?.minFloorMinutes).toBe(300);
    expect(minsRow?.meetsFloor).toBe(true);
    expect(minsRow?.varianceMinutes).toBe(20);
  });

  it('collects completed deadlines inside range and flags onTime accurately', () => {
    const state = createDefaultState('2026-04-01');
    const tasks: DeadlineTask[] = [
      {
        id: 'dl_on_time',
        title: 'تحویل گزارش',
        categoryId: 'cat_essentials',
        dueDate: '2026-04-05',
        estimatedMinutes: 120,
        completedMinutes: 100,
        priority: 1,
        energyRequired: 'deep',
        minSessionMinutes: 30,
        maxSessionMinutes: 90,
        status: 'completed',
        completedAt: '2026-04-04T19:00:00.000Z',
        createdAt: '2026-04-01T09:00:00.000Z'
      },
      {
        id: 'dl_late',
        title: 'ارسال ایمیل',
        categoryId: 'cat_essentials',
        dueDate: '2026-04-03',
        estimatedMinutes: 30,
        completedMinutes: 40,
        priority: 2,
        energyRequired: 'light',
        minSessionMinutes: 15,
        maxSessionMinutes: 30,
        status: 'completed',
        completedAt: '2026-04-06T11:30:00.000Z',
        createdAt: '2026-04-01T09:00:00.000Z'
      },
      {
        id: 'dl_outside',
        title: 'کار قدیمی',
        dueDate: '2026-03-20',
        estimatedMinutes: 60,
        completedMinutes: 60,
        priority: 3,
        energyRequired: 'medium',
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        status: 'completed',
        completedAt: '2026-03-25T10:00:00.000Z',
        createdAt: '2026-03-10T09:00:00.000Z'
      },
      {
        id: 'dl_active',
        title: 'هنوز تمام نشده',
        dueDate: '2026-04-07',
        estimatedMinutes: 60,
        completedMinutes: 15,
        priority: 1,
        energyRequired: 'medium',
        minSessionMinutes: 30,
        maxSessionMinutes: 60,
        status: 'active',
        createdAt: '2026-04-01T09:00:00.000Z'
      }
    ];
    state.deadlineTasks = tasks;

    const report = computeAnalyticsReport(state, '2026-04-01', '2026-04-07');
    expect(report.completedDeadlinesCount).toBe(2);
    expect(report.completedDeadlines).toEqual([
      {
        id: 'dl_late',
        title: 'ارسال ایمیل',
        categoryId: 'cat_essentials',
        dueDate: '2026-04-03',
        completedAt: '2026-04-06T11:30:00.000Z',
        estimatedMinutes: 30,
        completedMinutes: 40,
        onTime: false
      },
      {
        id: 'dl_on_time',
        title: 'تحویل گزارش',
        categoryId: 'cat_essentials',
        dueDate: '2026-04-05',
        completedAt: '2026-04-04T19:00:00.000Z',
        estimatedMinutes: 120,
        completedMinutes: 100,
        onTime: true
      }
    ]);
  });
});
