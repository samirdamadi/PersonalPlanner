import type {
  Category,
  DayOfWeek,
  DayOverride,
  GistSyncConfig,
  PlannerSettings,
  PlannerState,
  ScheduledBlock,
  TimeLogEntry,
  TimeWindow,
  TrackItem,
  WeeklyAvailability
} from '../types/domain';
import { DAY_ORDER } from '../utils/date';

const GITHUB_API_BASE = 'https://api.github.com/gists';
const CONFIG_FILE = 'planner-config.json';
const SCHEDULE_FILE = 'planner-schedule.json';
const LOG_FILE_PREFIX = 'planner-logs-';
const LOG_FILE_PATTERN = /^planner-logs-(.+)\.json$/;

interface GistApiFile {
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}

interface GistApiResponse {
  id?: string;
  html_url?: string;
  updated_at?: string;
  files?: Record<string, GistApiFile>;
}

interface PlannerConfigPayload {
  version: PlannerState['version'];
  updatedAt: PlannerState['updatedAt'];
  categories: PlannerState['categories'];
  trackItems: PlannerState['trackItems'];
  deadlineTasks: PlannerState['deadlineTasks'];
  weeklyAvailability: PlannerState['weeklyAvailability'];
  dayOverrides: PlannerState['dayOverrides'];
  carryoverItems: PlannerState['carryoverItems'];
  lastWarnings: PlannerState['lastWarnings'];
  settings: PlannerState['settings'];
}

interface PlannerSchedulePayload {
  updatedAt: string;
  scheduledBlocks: ScheduledBlock[];
}

interface PlannerLogsYearPayload {
  year: string;
  logs: TimeLogEntry[];
}

export interface GistSyncResult {
  gistId: string;
  syncedAt: string;
  htmlUrl?: string;
  filesCount: number;
  totalLogsCount: number;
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

function getLogYear(log: TimeLogEntry): string {
  const candidate = typeof log.date === 'string' ? log.date.slice(0, 4) : '';
  return /^\d{4}$/.test(candidate) ? candidate : 'other';
}

function buildHeaders(token: string, includeJsonContentType = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json'
  };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function buildHttpError(response: Response): Promise<Error> {
  let detail = '';
  try {
    const text = await response.text();
    if (text) {
      try {
        const parsed = JSON.parse(text) as { message?: string };
        detail = typeof parsed.message === 'string' ? parsed.message : text;
      } catch {
        detail = text;
      }
    }
  } catch {
    detail = '';
  }

  if (response.status === 401) {
    return new Error('توکن گیت‌هاب نامعتبر است یا منقضی شده است (401). لطفاً توکن با دسترسی gist را بررسی کنید.');
  }
  if (response.status === 403) {
    return new Error('دسترسی به Gist مجاز نیست یا محدودیت درخواست گیت‌هاب پر شده است (403).');
  }
  if (response.status === 404) {
    return new Error('Gist مورد نظر پیدا نشد (404). لطفاً شناسه Gist و دسترسی توکن را بررسی کنید.');
  }

  const suffix = detail ? `: ${detail}` : '';
  return new Error(`خطا در ارتباط با گیت‌هاب (کد ${response.status})${suffix}`);
}

async function executeFetch(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const suffix = message ? ` (${message})` : '';
    throw new Error(`خطای شبکه در اتصال به گیت‌هاب. لطفاً اتصال اینترنت را بررسی کنید.${suffix}`);
  }
}

function normalizeSettingsFromConfig(
  raw: unknown,
  existingToken: string,
  gistId: string
): PlannerSettings {
  const rawObj = isPlainObject(raw) ? raw : {};
  const rawGist = isPlainObject(rawObj.gistSync) ? rawObj.gistSync : {};

  const gistSync: GistSyncConfig = {
    token: existingToken,
    gistId: gistId || (typeof rawGist.gistId === 'string' ? rawGist.gistId : ''),
    autoSync: typeof rawGist.autoSync === 'boolean' ? rawGist.autoSync : false,
    ...(typeof rawGist.lastSyncedAt === 'string' ? { lastSyncedAt: rawGist.lastSyncedAt } : {}),
    ...(typeof rawGist.lastSyncError === 'string' ? { lastSyncError: rawGist.lastSyncError } : {})
  };

  return {
    horizonDays:
      typeof rawObj.horizonDays === 'number' && Number.isFinite(rawObj.horizonDays) && rawObj.horizonDays > 0
        ? Math.round(rawObj.horizonDays)
        : 14,
    bufferMinutes:
      typeof rawObj.bufferMinutes === 'number' && Number.isFinite(rawObj.bufferMinutes) && rawObj.bufferMinutes >= 0
        ? Math.round(rawObj.bufferMinutes)
        : 0,
    fillOptionalTime:
      typeof rawObj.fillOptionalTime === 'boolean' ? rawObj.fillOptionalTime : true,
    calendarDisplay:
      rawObj.calendarDisplay === 'gregorian' || rawObj.calendarDisplay === 'persian'
        ? rawObj.calendarDisplay
        : 'persian',
    theme: rawObj.theme === 'light' || rawObj.theme === 'dark' ? rawObj.theme : 'dark',
    gistSync
  };
}

function normalizeWeeklyAvailability(raw: unknown): WeeklyAvailability {
  if (!isPlainObject(raw)) {
    throw new Error('فایل تنظیمات Gist نامعتبر است: برنامه زمانی هفتگی (weeklyAvailability) وجود ندارد.');
  }

  const normalized: Partial<WeeklyAvailability> = {};
  for (const day of DAY_ORDER) {
    const value = raw[day];
    if (value === undefined) {
      normalized[day] = [];
      continue;
    }
    if (!Array.isArray(value)) {
      throw new Error(`فایل تنظیمات Gist نامعتبر است: بازه‌های زمانی روز ${day} باید آرایه باشند.`);
    }
    normalized[day] = value as TimeWindow[];
  }

  return normalized as Record<DayOfWeek, TimeWindow[]>;
}

export function buildGistFiles(state: PlannerState): Record<string, { content: string }> {
  const sanitizedConfig: PlannerConfigPayload = {
    version: state.version,
    updatedAt: state.updatedAt,
    categories: state.categories,
    trackItems: state.trackItems,
    deadlineTasks: state.deadlineTasks,
    weeklyAvailability: state.weeklyAvailability,
    dayOverrides: state.dayOverrides,
    carryoverItems: state.carryoverItems,
    lastWarnings: state.lastWarnings,
    settings: {
      ...state.settings,
      gistSync: {
        ...state.settings.gistSync,
        token: ''
      }
    }
  };

  const schedulePayload: PlannerSchedulePayload = {
    updatedAt: state.updatedAt,
    scheduledBlocks: state.scheduledBlocks
  };

  const files: Record<string, { content: string }> = {
    [CONFIG_FILE]: {
      content: JSON.stringify(sanitizedConfig, null, 2)
    },
    [SCHEDULE_FILE]: {
      content: JSON.stringify(schedulePayload, null, 2)
    }
  };

  const logsByYear = new Map<string, TimeLogEntry[]>();
  for (const log of state.timeLogs) {
    const year = getLogYear(log);
    const bucket = logsByYear.get(year);
    if (bucket) {
      bucket.push(log);
    } else {
      logsByYear.set(year, [log]);
    }
  }

  const sortedYears = Array.from(logsByYear.keys()).sort();
  for (const year of sortedYears) {
    const payload: PlannerLogsYearPayload = {
      year,
      logs: sortTimeLogs(logsByYear.get(year) ?? [])
    };
    files[`${LOG_FILE_PREFIX}${year}.json`] = {
      content: JSON.stringify(payload, null, 2)
    };
  }

  return files;
}

export function parseGistFiles(
  files: Record<string, { content?: string }>,
  existingToken: string,
  gistId: string
): PlannerState {
  const configEntry = files[CONFIG_FILE];
  if (!configEntry || typeof configEntry.content !== 'string') {
    throw new Error(`فایل اصلی تنظیمات (${CONFIG_FILE}) در Gist یافت نشد.`);
  }

  let parsedConfig: unknown;
  try {
    parsedConfig = JSON.parse(configEntry.content);
  } catch {
    throw new Error(`محتوای فایل ${CONFIG_FILE} در Gist نامعتبر است.`);
  }

  if (!isPlainObject(parsedConfig)) {
    throw new Error(`ساختار فایل ${CONFIG_FILE} در Gist نامعتبر است.`);
  }
  if (!Array.isArray(parsedConfig.categories)) {
    throw new Error('فایل تنظیمات Gist نامعتبر است: categories باید آرایه باشد.');
  }
  if (!Array.isArray(parsedConfig.trackItems)) {
    throw new Error('فایل تنظیمات Gist نامعتبر است: trackItems باید آرایه باشد.');
  }

  const weeklyAvailability = normalizeWeeklyAvailability(parsedConfig.weeklyAvailability);

  let scheduledBlocks: ScheduledBlock[] = [];
  const scheduleEntry = files[SCHEDULE_FILE];
  if (scheduleEntry && typeof scheduleEntry.content === 'string') {
    let parsedSchedule: unknown;
    try {
      parsedSchedule = JSON.parse(scheduleEntry.content);
    } catch {
      throw new Error(`محتوای فایل ${SCHEDULE_FILE} در Gist نامعتبر است.`);
    }
    if (isPlainObject(parsedSchedule) && Array.isArray(parsedSchedule.scheduledBlocks)) {
      scheduledBlocks = parsedSchedule.scheduledBlocks as ScheduledBlock[];
    }
  }

  const logFileNames = Object.keys(files)
    .filter((name) => LOG_FILE_PATTERN.test(name))
    .sort();

  const mergedLogs: TimeLogEntry[] = [];
  for (const fileName of logFileNames) {
    const entry = files[fileName];
    if (!entry || typeof entry.content !== 'string') continue;

    let parsedLogs: unknown;
    try {
      parsedLogs = JSON.parse(entry.content);
    } catch {
      throw new Error(`محتوای فایل گزارش ${fileName} در Gist نامعتبر است.`);
    }

    if (isPlainObject(parsedLogs) && Array.isArray(parsedLogs.logs)) {
      mergedLogs.push(...(parsedLogs.logs as TimeLogEntry[]));
    } else if (Array.isArray(parsedLogs)) {
      mergedLogs.push(...(parsedLogs as TimeLogEntry[]));
    }
  }

  return {
    version:
      typeof parsedConfig.version === 'number' && Number.isFinite(parsedConfig.version)
        ? parsedConfig.version
        : 1,
    updatedAt:
      typeof parsedConfig.updatedAt === 'string' && parsedConfig.updatedAt.trim().length > 0
        ? parsedConfig.updatedAt
        : new Date().toISOString(),
    categories: parsedConfig.categories as Category[],
    trackItems: parsedConfig.trackItems as TrackItem[],
    deadlineTasks: Array.isArray(parsedConfig.deadlineTasks) ? parsedConfig.deadlineTasks : [],
    weeklyAvailability,
    dayOverrides: isPlainObject(parsedConfig.dayOverrides)
      ? (parsedConfig.dayOverrides as Record<string, DayOverride>)
      : {},
    scheduledBlocks,
    timeLogs: sortTimeLogs(mergedLogs),
    carryoverItems: Array.isArray(parsedConfig.carryoverItems) ? parsedConfig.carryoverItems : [],
    lastWarnings: Array.isArray(parsedConfig.lastWarnings) ? parsedConfig.lastWarnings : [],
    settings: normalizeSettingsFromConfig(parsedConfig.settings, existingToken, gistId)
  };
}

export async function pushStateToGist(
  state: PlannerState,
  options?: { fetchFn?: typeof fetch }
): Promise<GistSyncResult> {
  const token = state.settings.gistSync.token.trim();
  if (!token) {
    throw new Error('برای همگام‌سازی با GitHub Gist، ابتدا توکن دسترسی (Personal Access Token) را وارد کنید.');
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const existingGistId = state.settings.gistSync.gistId.trim();
  const files = buildGistFiles(state);

  const isUpdate = existingGistId.length > 0;
  const url = isUpdate
    ? `${GITHUB_API_BASE}/${encodeURIComponent(existingGistId)}`
    : GITHUB_API_BASE;

  const body = isUpdate
    ? {
        description: 'ZamanYar PersonalPlanner Backup',
        files
      }
    : {
        description: 'ZamanYar PersonalPlanner Backup',
        public: false,
        files
      };

  const response = await executeFetch(fetchFn, url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: buildHeaders(token, true),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw await buildHttpError(response);
  }

  const data = (await response.json()) as GistApiResponse;
  const finalGistId = data.id || existingGistId;
  if (!finalGistId) {
    throw new Error('پاسخ گیت‌هاب فاقد شناسه Gist بود.');
  }

  return {
    gistId: finalGistId,
    syncedAt: data.updated_at || new Date().toISOString(),
    htmlUrl: data.html_url,
    filesCount: Object.keys(files).length,
    totalLogsCount: state.timeLogs.length
  };
}

export async function pullStateFromGist(
  config: Pick<GistSyncConfig, 'token' | 'gistId'>,
  options?: { fetchFn?: typeof fetch }
): Promise<{ state: PlannerState; remoteUpdatedAt: string; htmlUrl?: string }> {
  const token = config.token.trim();
  const gistId = config.gistId.trim();

  if (!token) {
    throw new Error('برای دریافت نسخه پشتیبان، ابتدا توکن گیت‌هاب را وارد کنید.');
  }
  if (!gistId) {
    throw new Error('برای دریافت نسخه پشتیبان، ابتدا شناسه Gist را وارد کنید.');
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const response = await executeFetch(
    fetchFn,
    `${GITHUB_API_BASE}/${encodeURIComponent(gistId)}`,
    {
      method: 'GET',
      headers: buildHeaders(token)
    }
  );

  if (!response.ok) {
    throw await buildHttpError(response);
  }

  const data = (await response.json()) as GistApiResponse;
  const rawFiles = data.files ?? {};
  const resolvedFiles: Record<string, { content?: string }> = {};

  for (const [fileName, fileEntry] of Object.entries(rawFiles)) {
    const needsRawFetch =
      (fileEntry.truncated === true || fileEntry.content === undefined) &&
      typeof fileEntry.raw_url === 'string' &&
      fileEntry.raw_url.length > 0;

    if (needsRawFetch && fileEntry.raw_url) {
      const rawResponse = await executeFetch(fetchFn, fileEntry.raw_url, {
        method: 'GET'
      });
      if (!rawResponse.ok) {
        throw await buildHttpError(rawResponse);
      }
      resolvedFiles[fileName] = { content: await rawResponse.text() };
    } else {
      resolvedFiles[fileName] = { content: fileEntry.content };
    }
  }

  const finalGistId = data.id || gistId;
  const state = parseGistFiles(resolvedFiles, token, finalGistId);
  return {
    state,
    remoteUpdatedAt: data.updated_at || state.updatedAt,
    htmlUrl: data.html_url
  };
}

export async function checkGistMetadata(
  config: Pick<GistSyncConfig, 'token' | 'gistId'>,
  options?: { fetchFn?: typeof fetch }
): Promise<{ remoteUpdatedAt: string; htmlUrl: string; fileNames: string[] }> {
  const token = config.token.trim();
  const gistId = config.gistId.trim();

  if (!token) {
    throw new Error('برای بررسی نسخه ابری، ابتدا توکن گیت‌هاب را وارد کنید.');
  }
  if (!gistId) {
    throw new Error('برای بررسی نسخه ابری، ابتدا شناسه Gist را وارد کنید.');
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const response = await executeFetch(
    fetchFn,
    `${GITHUB_API_BASE}/${encodeURIComponent(gistId)}`,
    {
      method: 'GET',
      headers: buildHeaders(token)
    }
  );

  if (!response.ok) {
    throw await buildHttpError(response);
  }

  const data = (await response.json()) as GistApiResponse;
  return {
    remoteUpdatedAt: data.updated_at || '',
    htmlUrl: data.html_url || '',
    fileNames: Object.keys(data.files ?? {}).sort()
  };
}
