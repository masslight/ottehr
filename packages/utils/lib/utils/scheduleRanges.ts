import type { Capacity, HourOfDay, ScheduleDay, ScheduleOverrideDay, ScheduleTimeRange } from './scheduleUtils';

/**
 * Helpers for the optional `ranges` list on a ScheduleDay / ScheduleOverrideDay: start–end stretches in
 * 10-minute steps ("08:30"–"12:00", "13:50"–"16:30"). When a day has `ranges`, they are the day's hours;
 * the legacy whole-hour `open`/`close` and minute `openingBuffer`/`closingBuffer` are still written
 * (see legacyHoursFromRanges) so readers that only know the legacy fields keep working.
 */

export const SCHEDULE_RANGE_STEP_MINUTES = 10;
const MINUTES_PER_DAY = 24 * 60;

export interface MinuteRange {
  start: number;
  end: number;
}

const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

/** "HH:mm" (00:00–24:00) → minutes after midnight; undefined when malformed. */
export const parseRangeTime = (value: unknown): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const match = TIME_PATTERN.exec(value);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59) return undefined;
  const total = hours * 60 + minutes;
  if (total > MINUTES_PER_DAY) return undefined;
  return total;
};

export const formatRangeTime = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

export const toScheduleTimeRanges = (ranges: MinuteRange[]): ScheduleTimeRange[] =>
  ranges.map(({ start, end }) => ({ start: formatRangeTime(start), end: formatRangeTime(end) }));

/**
 * Checks a list of ranges: every time is "HH:mm" on a 10-minute step within the day, each end is after its
 * start, and no two ranges overlap. Returns an error message, or undefined when valid.
 */
export const validateScheduleRanges = (ranges: unknown): string | undefined => {
  if (!Array.isArray(ranges)) return 'ranges must be an array';
  const parsed: MinuteRange[] = [];
  for (const range of ranges) {
    if (range === null || typeof range !== 'object') return 'each range must be an object with start and end';
    const start = parseRangeTime((range as ScheduleTimeRange).start);
    const end = parseRangeTime((range as ScheduleTimeRange).end);
    if (start === undefined || end === undefined) return 'range times must be "HH:mm" between 00:00 and 24:00';
    if (start % SCHEDULE_RANGE_STEP_MINUTES !== 0 || end % SCHEDULE_RANGE_STEP_MINUTES !== 0) {
      return `start and end times must be on ${SCHEDULE_RANGE_STEP_MINUTES}-minute steps (like 8:10 or 8:20).`;
    }
    if (end <= start) return 'each range must end after it starts';
    parsed.push({ start, end });
  }
  const sorted = [...parsed].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) return 'ranges must not overlap';
  }
  return undefined;
};

/** Parsed, sorted ranges. Assumes validated input; malformed entries are dropped. */
export const rangesToMinutes = (ranges: ScheduleTimeRange[]): MinuteRange[] =>
  ranges
    .map((r) => ({ start: parseRangeTime(r.start), end: parseRangeTime(r.end) }))
    .filter((r): r is MinuteRange => r.start !== undefined && r.end !== undefined && r.end > r.start)
    .sort((a, b) => a.start - b.start);

/** The day's ranges in minutes, or undefined when the day has no `ranges` (a legacy whole-hour day). */
export const getDayRangesInMinutes = (
  day: Pick<ScheduleDay | ScheduleOverrideDay, 'ranges'> | undefined
): MinuteRange[] | undefined => {
  if (!day || !Array.isArray(day.ranges)) return undefined;
  return rangesToMinutes(day.ranges);
};

/** True when [startMinute, startMinute + lengthMinutes) lies fully inside one of the ranges. */
export const fitsInsideOneRange = (startMinute: number, lengthMinutes: number, ranges: MinuteRange[]): boolean =>
  ranges.some((r) => startMinute >= r.start && startMinute + lengthMinutes <= r.end);

/**
 * Legacy fields for a day written with ranges, rounded out to whole hours: `open` = the hour the first range
 * starts in, `close` = the hour the last range ends in (rounded up), and the buffers carry the minutes, so
 * open + openingBuffer = first start and close − closingBuffer = last end. No ranges → 0/0.
 */
export const legacyHoursFromRanges = (
  ranges: MinuteRange[]
): Pick<ScheduleDay, 'open' | 'close' | 'openingBuffer' | 'closingBuffer'> => {
  if (ranges.length === 0) return { open: 0, close: 0, openingBuffer: 0, closingBuffer: 0 };
  const first = ranges[0].start;
  const last = ranges[ranges.length - 1].end;
  const open = Math.floor(first / 60);
  const close = Math.ceil(last / 60);
  return {
    open: open as HourOfDay,
    close: close as HourOfDay | 24,
    openingBuffer: first - open * 60,
    closingBuffer: close * 60 - last,
  };
};

/**
 * Capacity list for a provider (PractitionerRole) schedule day written with ranges: one provider in every hour
 * a range touches. Slot generation then keeps only slots fully inside one range. Written to `hours` so the
 * stored day stays readable by code that only knows the Capacity table.
 */
export const providerCapacityForRanges = (ranges: MinuteRange[]): Capacity[] => {
  const hours = new Set<number>();
  for (const r of ranges) {
    for (let h = Math.floor(r.start / 60); h * 60 < r.end; h++) hours.add(h);
  }
  return [...hours]
    .filter((h) => h >= 0 && h <= 23)
    .sort((a, b) => a - b)
    .map((hour) => ({ hour: hour as HourOfDay, capacity: 4, providers: 1 }));
};

/** A full ScheduleDay (weekday) written from ranges for a provider schedule. Empty ranges = not working. */
export const makeProviderScheduleDay = (ranges: MinuteRange[]): ScheduleDay => ({
  ...legacyHoursFromRanges(ranges),
  workingDay: ranges.length > 0,
  hours: providerCapacityForRanges(ranges),
  ranges: toScheduleTimeRanges(ranges),
});

/** A ScheduleOverrideDay written from ranges for a provider schedule. */
export const makeProviderOverrideDay = (ranges: MinuteRange[]): ScheduleOverrideDay => ({
  ...legacyHoursFromRanges(ranges),
  hours: providerCapacityForRanges(ranges),
  ranges: toScheduleTimeRanges(ranges),
});

/**
 * Working ranges of a legacy whole-hour day (no `ranges`), read the way slot generation reads it: an hour is
 * working when its capacity is above 0, trimmed by open + openingBuffer and close − closingBuffer. Used to
 * show and compare legacy provider schedules in minutes (assumption A3: > 0 = working, 0 = not working).
 */
export const legacyDayToRanges = (
  day: Pick<ScheduleDay, 'open' | 'close' | 'openingBuffer' | 'closingBuffer' | 'hours'>
): MinuteRange[] => {
  const close = day.close === 0 && day.open !== 0 ? 24 : day.close;
  const dayStart = day.open * 60 + (day.openingBuffer ?? 0);
  const dayEnd = close * 60 - (day.closingBuffer ?? 0);
  const workingHours = (day.hours ?? [])
    .filter((h) => (h.prebookSlots ?? h.providers ?? (h.capacity ?? 0) / 4) > 0)
    .map((h) => h.hour as number)
    .sort((a, b) => a - b);
  const ranges: MinuteRange[] = [];
  for (const hour of workingHours) {
    const start = Math.max(hour * 60, dayStart);
    const end = Math.min((hour + 1) * 60, dayEnd);
    if (end <= start) continue;
    const last = ranges[ranges.length - 1];
    if (last && last.end === start) last.end = end;
    else ranges.push({ start, end });
  }
  return ranges;
};

/** The day's working ranges: its `ranges` when present, else derived from the legacy fields. */
export const effectiveDayRanges = (
  day: Pick<ScheduleDay, 'open' | 'close' | 'openingBuffer' | 'closingBuffer' | 'hours' | 'ranges'>
): MinuteRange[] => getDayRangesInMinutes(day) ?? legacyDayToRanges(day);

export const sameRanges = (a: MinuteRange[], b: MinuteRange[]): boolean =>
  a.length === b.length && a.every((r, i) => r.start === b[i].start && r.end === b[i].end);
