export type DayOfWeek = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';

export type EnergyLevel = 'light' | 'medium' | 'deep';

export type BudgetMode = 'percent' | 'minutes_week';

export interface Category {
  id: string;
  name: string;
  color: string;
  /** 1 = highest priority */
  priority: number;
  minBudgetMode: BudgetMode;
  /** Percentage (0-100) or minutes per week depending on minBudgetMode */
  minBudgetValue: number;
  /** Optional categories (like تفریحات سالم) don't trigger neglect warnings */
  isOptional: boolean;
  archived?: boolean;
}

export type CadenceType =
  | 'daily'
  | 'flexible'
  | 'times_per_week'
  | 'weekends_only'
  | 'specific_days'
  | 'fixed_slots';

export interface FixedSlot {
  day: DayOfWeek;
  /** Minutes from 00:00 of that day; supports up to 1680 (04:00 next day) */
  startMinute: number;
  durationMinutes: number;
}

export interface CadenceRule {
  type: CadenceType;
  /** Desired number of distinct sessions per week */
  timesPerWeek?: number;
  /** Allowed weekdays for specific_days or weekends_only */
  allowedDays?: DayOfWeek[];
  /** Concrete fixed day/time slots for fixed_slots */
  fixedSlots?: FixedSlot[];
  /** Prefer spreading sessions across different days instead of clustering */
  preferSpread: boolean;
}

export interface TrackItem {
  id: string;
  categoryId: string;
  name: string;
  /** 1 = highest priority within its category */
  priority: number;
  active: boolean;
  targetScope: 'weekly' | 'monthly';
  /** Target minutes per week (if weekly) or per month (if monthly) */
  targetMinutes: number;
  cadence: CadenceRule;
  minSessionMinutes: number;
  maxSessionMinutes: number;
  energyRequired: EnergyLevel;
  /** Used to gently fill leftover free time when main targets are satisfied */
  isOptionalFiller?: boolean;
  notes?: string;
}

export type DeadlineStatus = 'active' | 'completed' | 'dropped';

export interface DeadlineTask {
  id: string;
  title: string;
  categoryId?: string;
  trackItemId?: string;
  /** YYYY-MM-DD */
  dueDate: string;
  estimatedMinutes: number;
  completedMinutes: number;
  /** 1 = urgent, 2 = high, 3 = normal */
  priority: 1 | 2 | 3;
  energyRequired: EnergyLevel;
  minSessionMinutes: number;
  maxSessionMinutes: number;
  status: DeadlineStatus;
  completedAt?: string;
  createdAt: string;
  notes?: string;
}

export interface TimeWindow {
  id: string;
  /** Minutes from 00:00 of the day; >= 1440 represents post-midnight belonging to that day */
  startMinute: number;
  endMinute: number;
  energy: EnergyLevel;
  label?: string;
}

export type WeeklyAvailability = Record<DayOfWeek, TimeWindow[]>;

export interface DayOverride {
  /** YYYY-MM-DD */
  date: string;
  mode: 'custom_windows' | 'unavailable';
  windows: TimeWindow[];
  note?: string;
}

export type BlockStatus = 'planned' | 'done' | 'partial' | 'skipped';

export interface ScheduledBlock {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  startMinute: number;
  endMinute: number;
  sourceType: 'track' | 'deadline';
  categoryId?: string;
  trackItemId?: string;
  deadlineTaskId?: string;
  title: string;
  energy: EnergyLevel;
  /** Pinned blocks are manually placed/locked and never moved by replanning */
  isPinned: boolean;
  status: BlockStatus;
  /** Deterministic human-readable reason explaining why this block was scheduled here */
  reason: string;
}

export type LogOutcome = 'done' | 'partial' | 'skipped' | 'unplanned';

export interface TimeLogEntry {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  blockId?: string;
  sourceType: 'track' | 'deadline';
  categoryId?: string;
  trackItemId?: string;
  deadlineTaskId?: string;
  title: string;
  plannedMinutes: number;
  actualMinutes: number;
  outcome: LogOutcome;
  note?: string;
  createdAt: string;
}

export type CarryoverTargetType = 'track_period' | 'deadline' | 'missed_block';
export type CarryoverStatus = 'pending' | 'carry_over' | 'drop';

export interface CarryoverItem {
  id: string;
  targetType: CarryoverTargetType;
  /** trackItemId or deadlineTaskId */
  refId: string;
  categoryId?: string;
  title: string;
  shortfallMinutes: number;
  /** YYYY-MM-DD of origin event */
  originDate: string;
  /** Week key or date key used to deduplicate prompts */
  originPeriodKey: string;
  status: CarryoverStatus;
  carriedMinutes?: number;
  /** Updated due date if user chooses to carry over an overdue deadline */
  newDueDate?: string;
  createdAt: string;
  resolvedAt?: string;
}

export type WarningCode =
  | 'DEADLINE_TIGHT'
  | 'BUDGET_OVERFLOW'
  | 'ENERGY_SHORTAGE'
  | 'TARGET_UNMET'
  | 'FIXED_CONFLICT';

export interface SchedulerWarning {
  id: string;
  severity: 'info' | 'warning' | 'error';
  code: WarningCode;
  message: string;
  refId?: string;
}

export interface GistSyncConfig {
  token: string;
  gistId: string;
  autoSync: boolean;
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface PlannerSettings {
  horizonDays: number;
  bufferMinutes: number;
  fillOptionalTime: boolean;
  calendarDisplay: 'persian' | 'gregorian';
  theme: 'dark' | 'light';
  gistSync: GistSyncConfig;
}

export interface PlannerState {
  version: number;
  updatedAt: string;
  categories: Category[];
  trackItems: TrackItem[];
  deadlineTasks: DeadlineTask[];
  weeklyAvailability: WeeklyAvailability;
  dayOverrides: Record<string, DayOverride>;
  scheduledBlocks: ScheduledBlock[];
  timeLogs: TimeLogEntry[];
  carryoverItems: CarryoverItem[];
  lastWarnings: SchedulerWarning[];
  settings: PlannerSettings;
}

export interface ScheduleResult {
  blocks: ScheduledBlock[];
  warnings: SchedulerWarning[];
  summary: {
    startDate: string;
    endDate: string;
    totalFreeMinutes: number;
    totalScheduledMinutes: number;
    deadlineScheduledMinutes: number;
    categoryMinutes: Record<string, number>;
  };
}

export interface CheckInBlockDecision {
  blockId: string;
  outcome: 'done' | 'partial' | 'skipped';
  actualMinutes: number;
  note?: string;
  /** Only relevant when actualMinutes < plannedMinutes */
  carryoverAction?: 'carry_over' | 'drop' | 'ask_later';
  carriedMinutes?: number;
}

export interface UnplannedLogInput {
  sourceType: 'track' | 'deadline';
  categoryId?: string;
  trackItemId?: string;
  deadlineTaskId?: string;
  title: string;
  actualMinutes: number;
  note?: string;
}
