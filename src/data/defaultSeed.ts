import type {
  Category,
  PlannerState,
  TrackItem,
  WeeklyAvailability
} from '../types/domain';
import { getTodayStr } from '../utils/date';

export const DEFAULT_CATEGORIES: Category[] = [
  {
    id: 'cat_essentials',
    name: 'ضروریات',
    color: '#6366f1',
    priority: 1,
    minBudgetMode: 'percent',
    minBudgetValue: 55,
    isOptional: false
  },
  {
    id: 'cat_constructive',
    name: 'تفریحات سازنده',
    color: '#10b981',
    priority: 2,
    minBudgetMode: 'percent',
    minBudgetValue: 25,
    isOptional: false
  },
  {
    id: 'cat_healthy',
    name: 'تفریحات سالم',
    color: '#f59e0b',
    priority: 3,
    minBudgetMode: 'percent',
    minBudgetValue: 10,
    isOptional: true
  }
];

export const DEFAULT_TRACK_ITEMS: TrackItem[] = [
  // ضروریات
  {
    id: 'trk_ai',
    categoryId: 'cat_essentials',
    name: 'مطالعه درباره AI و به‌روز بودن',
    priority: 1,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 240,
    cadence: { type: 'times_per_week', timesPerWeek: 4, preferSpread: true },
    minSessionMinutes: 30,
    maxSessionMinutes: 90,
    energyRequired: 'medium'
  },
  {
    id: 'trk_sysdesign',
    categoryId: 'cat_essentials',
    name: 'سیستم دیزاین در فنی',
    priority: 2,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 240,
    cadence: { type: 'times_per_week', timesPerWeek: 2, preferSpread: true },
    minSessionMinutes: 60,
    maxSessionMinutes: 120,
    energyRequired: 'deep'
  },
  {
    id: 'trk_vibecode',
    categoryId: 'cat_essentials',
    name: 'وایب‌کد',
    priority: 3,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 240,
    cadence: { type: 'times_per_week', timesPerWeek: 2, preferSpread: true },
    minSessionMinutes: 60,
    maxSessionMinutes: 120,
    energyRequired: 'deep'
  },
  {
    id: 'trk_job_book',
    categoryId: 'cat_essentials',
    name: 'کتاب خوندن مرتبط با شغل',
    priority: 4,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 180,
    cadence: { type: 'times_per_week', timesPerWeek: 3, preferSpread: true },
    minSessionMinutes: 30,
    maxSessionMinutes: 60,
    energyRequired: 'light'
  },
  {
    id: 'trk_twitter',
    categoryId: 'cat_essentials',
    name: 'گشتن در توییتر و پیگیری مسئله',
    priority: 5,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 120,
    cadence: { type: 'times_per_week', timesPerWeek: 4, preferSpread: true },
    minSessionMinutes: 20,
    maxSessionMinutes: 45,
    energyRequired: 'light'
  },

  // تفریحات سازنده
  {
    id: 'trk_futsal',
    categoryId: 'cat_constructive',
    name: 'فوتسال',
    priority: 1,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 90,
    cadence: {
      type: 'specific_days',
      timesPerWeek: 1,
      allowedDays: ['wed', 'thu', 'fri'],
      preferSpread: true
    },
    minSessionMinutes: 90,
    maxSessionMinutes: 90,
    energyRequired: 'medium'
  },
  {
    id: 'trk_poetry',
    categoryId: 'cat_constructive',
    name: 'خواندن شعر کلاسیک فارسی',
    priority: 2,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 120,
    cadence: { type: 'times_per_week', timesPerWeek: 3, preferSpread: true },
    minSessionMinutes: 30,
    maxSessionMinutes: 45,
    energyRequired: 'light'
  },
  {
    id: 'trk_veritasium',
    categoryId: 'cat_constructive',
    name: 'ویدئوهای چنل ورتاسیوم یوتوب',
    priority: 3,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 90,
    cadence: { type: 'times_per_week', timesPerWeek: 2, preferSpread: true },
    minSessionMinutes: 30,
    maxSessionMinutes: 60,
    energyRequired: 'light'
  },

  // تفریحات سالم (اختیاری / زمان‌پرکن)
  {
    id: 'trk_friends',
    categoryId: 'cat_healthy',
    name: 'معاشرت با رفیقام',
    priority: 1,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 120,
    cadence: { type: 'weekends_only', allowedDays: ['thu', 'fri'], preferSpread: true },
    minSessionMinutes: 60,
    maxSessionMinutes: 150,
    energyRequired: 'light',
    isOptionalFiller: true
  },
  {
    id: 'trk_music',
    categoryId: 'cat_healthy',
    name: 'موسیقی، ساز، رقص، آواز',
    priority: 2,
    active: true,
    targetScope: 'weekly',
    targetMinutes: 90,
    cadence: { type: 'flexible', preferSpread: true },
    minSessionMinutes: 20,
    maxSessionMinutes: 60,
    energyRequired: 'light',
    isOptionalFiller: true
  },
  {
    id: 'trk_movies',
    categoryId: 'cat_healthy',
    name: 'فیلم',
    priority: 3,
    active: true,
    targetScope: 'monthly',
    targetMinutes: 360,
    cadence: { type: 'weekends_only', allowedDays: ['wed', 'thu', 'fri'], preferSpread: true },
    minSessionMinutes: 90,
    maxSessionMinutes: 150,
    energyRequired: 'light',
    isOptionalFiller: true
  }
];

/**
 * Reflects the user's exact weekly free time (gym already deducted):
 * - Sat: 00:00-02:00 late night (2h, light/tired)
 * - Sun: 3h (medium)
 * - Mon: 00:00-02:00 late night (2h, light/tired)
 * - Tue: 3h (medium)
 * - Wed: after 12:00 noon until midnight (default 6h split deep+medium, editable)
 * - Thu: ~7h (deep + medium)
 * - Fri: ~8h (deep + medium)
 */
export const DEFAULT_WEEKLY_AVAILABILITY: WeeklyAvailability = {
  sat: [
    { id: 'win_sat_1', startMinute: 1440, endMinute: 1560, energy: 'light', label: 'آخر شب (سبک)' }
  ],
  sun: [
    { id: 'win_sun_1', startMinute: 1200, endMinute: 1380, energy: 'medium', label: 'شب (۳ ساعت)' }
  ],
  mon: [
    { id: 'win_mon_1', startMinute: 1440, endMinute: 1560, energy: 'light', label: 'آخر شب (سبک)' }
  ],
  tue: [
    { id: 'win_tue_1', startMinute: 1200, endMinute: 1380, energy: 'medium', label: 'شب (۳ ساعت)' }
  ],
  wed: [
    { id: 'win_wed_1', startMinute: 900, endMinute: 1140, energy: 'deep', label: 'بعدازظهر (عمیق)' },
    { id: 'win_wed_2', startMinute: 1200, endMinute: 1380, energy: 'medium', label: 'شب' }
  ],
  thu: [
    { id: 'win_thu_1', startMinute: 600, endMinute: 840, energy: 'deep', label: 'صبح تا ظهر (عمیق)' },
    { id: 'win_thu_2', startMinute: 960, endMinute: 1140, energy: 'medium', label: 'عصر' }
  ],
  fri: [
    { id: 'win_fri_1', startMinute: 600, endMinute: 840, energy: 'deep', label: 'صبح تا ظهر (عمیق)' },
    { id: 'win_fri_2', startMinute: 960, endMinute: 1200, energy: 'medium', label: 'عصر تا شب' }
  ]
};

export function createDefaultState(today: string = getTodayStr()): PlannerState {
  return {
    version: 1,
    updatedAt: new Date(`${today}T12:00:00.000Z`).toISOString(),
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    trackItems: DEFAULT_TRACK_ITEMS.map((t) => ({
      ...t,
      cadence: {
        ...t.cadence,
        allowedDays: t.cadence.allowedDays ? [...t.cadence.allowedDays] : undefined,
        fixedSlots: t.cadence.fixedSlots ? t.cadence.fixedSlots.map((s) => ({ ...s })) : undefined
      }
    })),
    deadlineTasks: [],
    weeklyAvailability: {
      sat: DEFAULT_WEEKLY_AVAILABILITY.sat.map((w) => ({ ...w })),
      sun: DEFAULT_WEEKLY_AVAILABILITY.sun.map((w) => ({ ...w })),
      mon: DEFAULT_WEEKLY_AVAILABILITY.mon.map((w) => ({ ...w })),
      tue: DEFAULT_WEEKLY_AVAILABILITY.tue.map((w) => ({ ...w })),
      wed: DEFAULT_WEEKLY_AVAILABILITY.wed.map((w) => ({ ...w })),
      thu: DEFAULT_WEEKLY_AVAILABILITY.thu.map((w) => ({ ...w })),
      fri: DEFAULT_WEEKLY_AVAILABILITY.fri.map((w) => ({ ...w }))
    },
    dayOverrides: {},
    scheduledBlocks: [],
    timeLogs: [],
    carryoverItems: [],
    lastWarnings: [],
    settings: {
      horizonDays: 14,
      bufferMinutes: 0,
      fillOptionalTime: true,
      calendarDisplay: 'persian',
      theme: 'dark',
      gistSync: {
        token: '',
        gistId: '',
        autoSync: false
      }
    }
  };
}
