import type {
  Category,
  DayOfWeek,
  DayOverride,
  GistSyncConfig,
  PlannerSettings,
  PlannerState,
  TimeLogEntry,
  TimeWindow,
  TrackItem,
  WeeklyAvailability
} from '../types/domain';
import { DAY_ORDER } from '../utils/date';

const DB_NAME = 'zaman-yar-db';
const DB_VERSION = 1;
const META_STORE = 'meta';
const LOGS_STORE = 'logs';
const CORE_KEY = 'planner_core';
const FALLBACK_STORAGE_KEY = 'zaman_yar_fallback_state';

interface StoredTimeLog extends TimeLogEntry {
  year: string;
}

type PlannerCore = Omit<PlannerState, 'timeLogs'>;

export interface StoragePersistenceInfo {
  persisted: boolean;
  usageBytes?: number;
  quotaBytes?: number;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sortTimeLogs(logs: TimeLogEntry[]): TimeLogEntry[] {
  return [...logs].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
    return a.id.localeCompare(b.id);
  });
}

function stripYearField(record: StoredTimeLog | TimeLogEntry): TimeLogEntry {
  const { year: _year, ...entry } = record as StoredTimeLog;
  void _year;
  return entry;
}

function toStoredLog(log: TimeLogEntry): StoredTimeLog {
  return {
    ...log,
    year: log.date.slice(0, 4)
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }

      if (!db.objectStoreNames.contains(LOGS_STORE)) {
        const logsStore = db.createObjectStore(LOGS_STORE, { keyPath: 'id' });
        logsStore.createIndex('by_date', 'date', { unique: false });
        logsStore.createIndex('by_year', 'year', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('خطا در باز کردن پایگاه داده محلی'));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('خطا در تراکنش پایگاه داده محلی'));
    tx.onabort = () => reject(tx.error ?? new Error('تراکنش پایگاه داده محلی لغو شد'));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('خطا در خواندن از پایگاه داده محلی'));
  });
}

function readFallbackState(): PlannerState | null {
  if (!hasLocalStorage()) return null;
  try {
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlannerState;
    if (!isPlainObject(parsed)) return null;
    return {
      ...parsed,
      timeLogs: sortTimeLogs(Array.isArray(parsed.timeLogs) ? parsed.timeLogs : [])
    };
  } catch {
    return null;
  }
}

function writeFallbackState(state: PlannerState): void {
  if (!hasLocalStorage()) return;
  localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(state));
}

function removeFallbackState(): void {
  if (!hasLocalStorage()) return;
  try {
    localStorage.removeItem(FALLBACK_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted browser contexts.
  }
}

function buildDefaultSettings(existingToken?: string): PlannerSettings {
  return {
    horizonDays: 14,
    bufferMinutes: 0,
    fillOptionalTime: true,
    calendarDisplay: 'persian',
    theme: 'dark',
    gistSync: {
      token: existingToken ?? '',
      gistId: '',
      autoSync: false
    }
  };
}

function normalizeSettings(raw: unknown, existingToken?: string): PlannerSettings {
  const defaults = buildDefaultSettings(existingToken);
  if (!isPlainObject(raw)) {
    return defaults;
  }

  const rawGist = isPlainObject(raw.gistSync) ? raw.gistSync : {};
  const importedToken = typeof rawGist.token === 'string' ? rawGist.token : '';
  const finalToken = importedToken.trim().length > 0 ? importedToken : (existingToken ?? '');

  const gistSync: GistSyncConfig = {
    token: finalToken,
    gistId: typeof rawGist.gistId === 'string' ? rawGist.gistId : '',
    autoSync: typeof rawGist.autoSync === 'boolean' ? rawGist.autoSync : false,
    ...(typeof rawGist.lastSyncedAt === 'string' ? { lastSyncedAt: rawGist.lastSyncedAt } : {}),
    ...(typeof rawGist.lastSyncError === 'string' ? { lastSyncError: rawGist.lastSyncError } : {})
  };

  const horizonDays =
    typeof raw.horizonDays === 'number' && Number.isFinite(raw.horizonDays) && raw.horizonDays > 0
      ? Math.round(raw.horizonDays)
      : defaults.horizonDays;

  const bufferMinutes =
    typeof raw.bufferMinutes === 'number' && Number.isFinite(raw.bufferMinutes) && raw.bufferMinutes >= 0
      ? Math.round(raw.bufferMinutes)
      : defaults.bufferMinutes;

  return {
    horizonDays,
    bufferMinutes,
    fillOptionalTime:
      typeof raw.fillOptionalTime === 'boolean' ? raw.fillOptionalTime : defaults.fillOptionalTime,
    calendarDisplay:
      raw.calendarDisplay === 'gregorian' || raw.calendarDisplay === 'persian'
        ? raw.calendarDisplay
        : defaults.calendarDisplay,
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : defaults.theme,
    gistSync
  };
}

function normalizeWeeklyAvailability(raw: unknown): WeeklyAvailability {
  if (!isPlainObject(raw)) {
    throw new Error('ساختار فایل پشتیبان نامعتبر است: برنامه زمانی هفتگی (weeklyAvailability) وجود ندارد.');
  }

  const normalized: Partial<WeeklyAvailability> = {};
  for (const day of DAY_ORDER) {
    const value = raw[day];
    if (value === undefined) {
      normalized[day] = [];
      continue;
    }
    if (!Array.isArray(value)) {
      throw new Error(`ساختار فایل پشتیبان نامعتبر است: بازه‌های زمانی روز ${day} باید آرایه باشند.`);
    }
    normalized[day] = value as TimeWindow[];
  }

  return normalized as Record<DayOfWeek, TimeWindow[]>;
}

export async function requestPersistentStorage(): Promise<StoragePersistenceInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { persisted: false };
  }

  let persisted = false;
  let usageBytes: number | undefined;
  let quotaBytes: number | undefined;

  try {
    if (typeof navigator.storage.persist === 'function') {
      persisted = await navigator.storage.persist();
    } else if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    persisted = false;
  }

  try {
    if (typeof navigator.storage.estimate === 'function') {
      const estimate = await navigator.storage.estimate();
      usageBytes = estimate.usage;
      quotaBytes = estimate.quota;
    }
  } catch {
    // Ignore estimate errors when unsupported.
  }

  return { persisted, usageBytes, quotaBytes };
}

export async function loadPlannerState(): Promise<PlannerState | null> {
  if (!hasIndexedDb()) {
    return readFallbackState();
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction([META_STORE, LOGS_STORE], 'readonly');
    const metaStore = tx.objectStore(META_STORE);
    const logsStore = tx.objectStore(LOGS_STORE);

    const [core, storedLogs] = await Promise.all([
      requestToPromise<PlannerCore | undefined>(metaStore.get(CORE_KEY)),
      requestToPromise<StoredTimeLog[]>(logsStore.getAll()),
      waitForTransaction(tx)
    ]);

    if (!core) {
      return null;
    }

    const timeLogs = sortTimeLogs(storedLogs.map(stripYearField));
    return {
      ...core,
      timeLogs
    };
  } finally {
    db?.close();
  }
}

export async function savePlannerState(state: PlannerState): Promise<void> {
  if (!hasIndexedDb()) {
    writeFallbackState(state);
    return;
  }

  const { timeLogs, ...core } = state;

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction([META_STORE, LOGS_STORE], 'readwrite');
    const metaStore = tx.objectStore(META_STORE);
    const logsStore = tx.objectStore(LOGS_STORE);

    metaStore.put(core, CORE_KEY);
    logsStore.clear();
    for (const log of timeLogs) {
      logsStore.put(toStoredLog(log));
    }

    await waitForTransaction(tx);
  } finally {
    db?.close();
  }
}

export async function queryLogsByDateRange(
  fromDate: string,
  toDate: string
): Promise<TimeLogEntry[]> {
  if (fromDate > toDate) {
    return [];
  }

  if (!hasIndexedDb()) {
    const fallback = readFallbackState();
    if (!fallback) return [];
    return sortTimeLogs(
      fallback.timeLogs.filter((log) => log.date >= fromDate && log.date <= toDate)
    );
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(LOGS_STORE, 'readonly');
    const index = tx.objectStore(LOGS_STORE).index('by_date');
    const range = IDBKeyRange.bound(fromDate, toDate);

    const [matched] = await Promise.all([
      requestToPromise<StoredTimeLog[]>(index.getAll(range)),
      waitForTransaction(tx)
    ]);

    return sortTimeLogs(matched.map(stripYearField));
  } finally {
    db?.close();
  }
}

export async function clearPlannerDatabase(): Promise<void> {
  removeFallbackState();

  if (!hasIndexedDb()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction([META_STORE, LOGS_STORE], 'readwrite');
    tx.objectStore(META_STORE).clear();
    tx.objectStore(LOGS_STORE).clear();
    await waitForTransaction(tx);
  } finally {
    db?.close();
  }
}

export function exportStateToJson(
  state: PlannerState,
  options?: { includeToken?: boolean }
): string {
  const includeToken = options?.includeToken === true;
  const sanitized: PlannerState = {
    ...state,
    settings: {
      ...state.settings,
      gistSync: {
        ...state.settings.gistSync,
        token: includeToken ? state.settings.gistSync.token : ''
      }
    }
  };

  return JSON.stringify(sanitized, null, 2);
}

export function importStateFromJson(jsonText: string, existingToken?: string): PlannerState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('فایل JSON نامعتبر است و قابل خواندن نیست.');
  }

  if (!isPlainObject(parsed)) {
    throw new Error('ساختار فایل پشتیبان نامعتبر است: باید یک شیء JSON باشد.');
  }

  if (!Array.isArray(parsed.categories)) {
    throw new Error('ساختار فایل پشتیبان نامعتبر است: فهرست دسته‌بندی‌ها (categories) باید آرایه باشد.');
  }

  if (!Array.isArray(parsed.trackItems)) {
    throw new Error('ساختار فایل پشتیبان نامعتبر است: فهرست مسیرها (trackItems) باید آرایه باشد.');
  }

  const weeklyAvailability = normalizeWeeklyAvailability(parsed.weeklyAvailability);

  const timeLogs = Array.isArray(parsed.timeLogs)
    ? sortTimeLogs(parsed.timeLogs as TimeLogEntry[])
    : [];

  return {
    version:
      typeof parsed.version === 'number' && Number.isFinite(parsed.version) ? parsed.version : 1,
    updatedAt:
      typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim().length > 0
        ? parsed.updatedAt
        : new Date().toISOString(),
    categories: parsed.categories as Category[],
    trackItems: parsed.trackItems as TrackItem[],
    deadlineTasks: Array.isArray(parsed.deadlineTasks) ? parsed.deadlineTasks : [],
    weeklyAvailability,
    dayOverrides: isPlainObject(parsed.dayOverrides)
      ? (parsed.dayOverrides as Record<string, DayOverride>)
      : {},
    scheduledBlocks: Array.isArray(parsed.scheduledBlocks) ? parsed.scheduledBlocks : [],
    timeLogs,
    carryoverItems: Array.isArray(parsed.carryoverItems) ? parsed.carryoverItems : [],
    lastWarnings: Array.isArray(parsed.lastWarnings) ? parsed.lastWarnings : [],
    settings: normalizeSettings(parsed.settings, existingToken)
  };
}
