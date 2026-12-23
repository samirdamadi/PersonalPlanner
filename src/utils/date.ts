import type { DayOfWeek, EnergyLevel } from '../types/domain';

export const DAY_ORDER: DayOfWeek[] = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];

export const DAY_LABELS_FA: Record<DayOfWeek, string> = {
  sat: 'شنبه',
  sun: 'یکشنبه',
  mon: 'دوشنبه',
  tue: 'سه‌شنبه',
  wed: 'چهارشنبه',
  thu: 'پنجشنبه',
  fri: 'جمعه'
};

export const DAY_SHORT_FA: Record<DayOfWeek, string> = {
  sat: 'ش',
  sun: 'ی',
  mon: 'د',
  tue: 'س',
  wed: 'چ',
  thu: 'پ',
  fri: 'ج'
};

export const ENERGY_LABELS_FA: Record<EnergyLevel, string> = {
  light: 'سبک / خسته',
  medium: 'متوسط',
  deep: 'عمیق / پرانرژی'
};

const JS_DAY_TO_DOW: DayOfWeek[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Parse YYYY-MM-DD safely at UTC noon to prevent local timezone rollovers */
export function parseDateUTC(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

export function formatDateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Local today as YYYY-MM-DD */
export function getTodayStr(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, days: number): string {
  const dt = parseDateUTC(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatDateUTC(dt);
}

export function diffDays(fromStr: string, toStr: string): number {
  const a = parseDateUTC(fromStr).getTime();
  const b = parseDateUTC(toStr).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function getDayOfWeek(dateStr: string): DayOfWeek {
  const dt = parseDateUTC(dateStr);
  return JS_DAY_TO_DOW[dt.getUTCDay()];
}

export function getDayIndexSatStart(day: DayOfWeek): number {
  return DAY_ORDER.indexOf(day);
}

/** Start of the Saturday–Friday week containing dateStr */
export function getWeekStartSat(dateStr: string): string {
  const dow = getDayOfWeek(dateStr);
  const offset = getDayIndexSatStart(dow);
  return addDays(dateStr, -offset);
}

export function getWeekEndFri(dateStr: string): string {
  return addDays(getWeekStartSat(dateStr), 6);
}

export function getWeekKey(dateStr: string): string {
  return `W-${getWeekStartSat(dateStr)}`;
}

export function getMonthRange(dateStr: string): { start: string; end: string; key: string; daysInMonth: number } {
  const [y, m] = dateStr.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    start: `${y}-${mm}-01`,
    end: `${y}-${mm}-${String(daysInMonth).padStart(2, '0')}`,
    key: `${y}-${mm}`,
    daysInMonth
  };
}

export function getDateRange(startDate: string, endDate: string): string[] {
  const count = diffDays(startDate, endDate);
  if (count < 0) return [];
  const res: string[] = [];
  for (let i = 0; i <= count; i++) {
    res.push(addDays(startDate, i));
  }
  return res;
}

/** Convert ASCII digits to Persian digits for UI display */
export function toPersianDigits(input: string | number): string {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(input).replace(/\d/g, (d) => map[Number(d)]);
}

/** Format minute offset (0..1680) into HH:MM; values >= 1440 wrap past midnight */
export function formatMinuteClock(minute: number, persianDigits = true): string {
  const normalized = ((minute % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  const text = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return persianDigits ? toPersianDigits(text) : text;
}

export function isPostMidnightMinute(minute: number): boolean {
  return minute >= 1440;
}

export function formatTimeRange(startMinute: number, endMinute: number, persianDigits = true): string {
  const start = formatMinuteClock(startMinute, persianDigits);
  const end = formatMinuteClock(endMinute, persianDigits);
  const suffix = startMinute >= 1440 ? ' بامداد' : '';
  return `${start} – ${end}${suffix}`;
}

export function formatDurationFa(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${toPersianDigits(m)} دقیقه`;
  if (m === 0) return `${toPersianDigits(h)} ساعت`;
  return `${toPersianDigits(h)} ساعت و ${toPersianDigits(m)} دقیقه`;
}

export function formatDurationCompact(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${toPersianDigits(m)}د`;
  if (m === 0) return `${toPersianDigits(h)}س`;
  return `${toPersianDigits(h)}س ${toPersianDigits(m)}د`;
}

export function formatDisplayDate(
  dateStr: string,
  calendar: 'persian' | 'gregorian' = 'persian',
  options?: { includeWeekday?: boolean; compact?: boolean }
): string {
  const dt = parseDateUTC(dateStr);
  const locale = calendar === 'persian' ? 'fa-IR-u-ca-persian' : 'fa-IR';
  try {
    const fmt = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: options?.includeWeekday ? 'long' : undefined,
      day: 'numeric',
      month: options?.compact ? 'short' : 'long',
      year: options?.compact ? undefined : 'numeric'
    });
    return fmt.format(dt);
  } catch {
    return dateStr;
  }
}

export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}
