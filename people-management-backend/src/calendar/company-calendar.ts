/**
 * Pure, dependency-free date/location/salary rules shared by attendance, leaves, reports and the salary countdown.
 *
 * Why this exists: every number the app shows depends on the *company's* calendar (time zone, weekly off days,
 * holidays), not on the server's time zone or on constants. All "day" values here are plain `YYYY-MM-DD` keys, which
 * are time-zone independent; a time zone is only needed to turn an instant (a punch) into a key or a time of day.
 */

export type DateKey = string; // 'YYYY-MM-DD'

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_WEEKLY_OFF = [0, 6]; // Sunday, Saturday (0 = Sunday … 6 = Saturday)

const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateKey(value: unknown): value is DateKey {
  if (typeof value !== 'string') return false;
  const m = KEY_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Normalises what the database/driver may hand back for a `date` column (string or Date) to a key. */
export function toKey(value: string | Date): DateKey {
  if (typeof value === 'string') return value.slice(0, 10);
  // A JS Date that came from a `date` column is local midnight; one built from a key is UTC midnight. Neither is an
  // "instant" in the user's sense, so read it back the same way the driver wrote it (local fields).
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function parts(key: DateKey): [number, number, number] {
  const m = KEY_RE.exec(key);
  if (!m) throw new Error(`Invalid date key: ${key}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function fromUtc(ms: number): DateKey {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function addDays(key: DateKey, n: number): DateKey {
  const [y, m, d] = parts(key);
  return fromUtc(Date.UTC(y, m - 1, d + n));
}

/** 0 = Sunday … 6 = Saturday, for a calendar date (independent of any time zone). */
export function weekday(key: DateKey): number {
  const [y, m, d] = parts(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function compareKeys(a: DateKey, b: DateKey): number {
  return a < b ? -1 : a > b ? 1 : 0; // fixed-width ISO keys sort lexically
}

export function maxKey(a: DateKey, b: DateKey): DateKey { return compareKeys(a, b) >= 0 ? a : b; }
export function minKey(a: DateKey, b: DateKey): DateKey { return compareKeys(a, b) <= 0 ? a : b; }

/** Every day from `from` to `to`, inclusive. Empty when `from > to`. */
export function eachDay(from: DateKey, to: DateKey): DateKey[] {
  const out: DateKey[] = [];
  for (let k = from; compareKeys(k, to) <= 0; k = addDays(k, 1)) out.push(k);
  return out;
}

export function monthRange(year: number, month: number): { start: DateKey; end: DateKey } {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${String(last).padStart(2, '0')}` };
}

// ---- time zones -----------------------------------------------------------------------------------------------

export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function zoned(date: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(date)) p[part.type] = part.value;
  return { key: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** The calendar day it is, in that time zone, at the given instant. */
export function dateKeyInTz(instant: Date, tz: string): DateKey {
  return zoned(instant, tz).key;
}

/** Minutes since local midnight, in that time zone. */
export function minutesOfDayInTz(instant: Date, tz: string): number {
  return zoned(instant, tz).minutes;
}

export function timeToMinutes(time: string | null | undefined): number | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Late = punch-in strictly after (shift start, or the company's default start) + grace, measured in the company's
 * time zone. Same rule as the SQL used by the company report (see AttendanceService.getCompanyMonthlyStats).
 */
export function isLate(
  punchIn: Date,
  tz: string,
  startTime: string | null | undefined,
  companyStartTime: string,
  graceMinutes: number,
): boolean {
  const start = timeToMinutes(startTime) ?? timeToMinutes(companyStartTime) ?? 9 * 60;
  return minutesOfDayInTz(punchIn, tz) > start + graceMinutes;
}

// ---- the company calendar ---------------------------------------------------------------------------------------

export interface CalendarConfig {
  timezone: string;
  weeklyOff: number[];
  /** Non-optional holidays only: optional holidays are working days for everyone. */
  holidays: Iterable<DateKey>;
}

export type DayType = 'working' | 'weekly_off' | 'holiday';

export class CompanyCalendar {
  readonly timezone: string;
  private readonly weeklyOff: Set<number>;
  private readonly holidays: Set<DateKey>;

  constructor(cfg: CalendarConfig) {
    this.timezone = cfg.timezone;
    this.weeklyOff = new Set(cfg.weeklyOff);
    this.holidays = new Set(cfg.holidays);
  }

  today(now: Date = new Date()): DateKey { return dateKeyInTz(now, this.timezone); }

  dayType(key: DateKey): DayType {
    if (this.holidays.has(key)) return 'holiday';
    if (this.weeklyOff.has(weekday(key))) return 'weekly_off';
    return 'working';
  }

  isWorkingDay(key: DateKey): boolean { return this.dayType(key) === 'working'; }

  workingDays(from: DateKey, to: DateKey): DateKey[] {
    return eachDay(from, to).filter((k) => this.isWorkingDay(k));
  }

  /**
   * Leave days used by a request: working days in the range (clipped to `clip` when given); a half day counts 0.5
   * and only makes sense for a single day.
   */
  leaveDays(from: DateKey, to: DateKey, duration: string | null | undefined, clip?: { from: DateKey; to: DateKey }): number {
    const start = clip ? maxKey(from, clip.from) : from;
    const end = clip ? minKey(to, clip.to) : to;
    const days = this.workingDays(start, end).length;
    return duration === 'Half Day' ? days * 0.5 : days;
  }
}

// ---- location ---------------------------------------------------------------------------------------------------

/** Great-circle distance in metres (haversine). */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type GeofenceMode = 'off' | 'flag' | 'block';

export interface OfficeConfig {
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  mode: GeofenceMode;
}

export interface LocationCheck {
  /** false when the company has not set an office location or the mode is 'off': nothing is enforced or reported. */
  configured: boolean;
  mode: GeofenceMode;
  /** null when it could not be decided (not configured, or no usable coordinates). */
  withinRange: boolean | null;
  distanceMeters: number | null;
  radiusMeters: number;
  reason: 'ok' | 'not_configured' | 'no_location' | 'mock_location' | 'outside';
}

export function checkLocation(
  office: OfficeConfig,
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  isMock = false,
): LocationCheck {
  const configured = office.mode !== 'off' && office.latitude != null && office.longitude != null;
  const base = { configured, mode: office.mode, radiusMeters: office.radiusMeters };
  if (!configured) return { ...base, withinRange: null, distanceMeters: null, reason: 'not_configured' };
  const usable = typeof latitude === 'number' && typeof longitude === 'number'
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  if (!usable) return { ...base, withinRange: false, distanceMeters: null, reason: 'no_location' };
  const d = Math.round(distanceMeters(office.latitude!, office.longitude!, latitude as number, longitude as number));
  if (isMock) return { ...base, withinRange: false, distanceMeters: d, reason: 'mock_location' };
  const within = d <= office.radiusMeters;
  return { ...base, withinRange: within, distanceMeters: d, reason: within ? 'ok' : 'outside' };
}

// ---- salary countdown -------------------------------------------------------------------------------------------

export interface SalaryCountdown {
  salaryDay: number;
  /** The date the next salary is due, `YYYY-MM-DD` (a calendar date: no time zone). */
  nextSalaryDate: DateKey;
  daysRemaining: number;
}

export function salaryCountdown(salaryDay: number, today: DateKey): SalaryCountdown {
  const day = Number.isFinite(salaryDay) ? Math.min(31, Math.max(1, Math.floor(salaryDay))) : 1;
  const [y, m, d] = parts(today);
  const lastOf = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate(); // mm is 1-based
  const thisMonth = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, lastOf(y, m))).padStart(2, '0')}`;
  let next = thisMonth;
  if (compareKeys(today, thisMonth) > 0) {
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    next = `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(day, lastOf(ny, nm))).padStart(2, '0')}`;
  }
  const [a, b, c] = parts(next);
  const diff = Math.round((Date.UTC(a, b - 1, c) - Date.UTC(y, m - 1, d)) / 86_400_000);
  return { salaryDay: day, nextSalaryDate: next, daysRemaining: diff };
}
