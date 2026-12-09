import { DateTime } from 'luxon';
import { OVERRIDE_DATE_FORMAT } from 'utils/lib/types/common';
import {
  effectiveDayRanges,
  makeProviderOverrideDay,
  makeProviderScheduleDay,
  MinuteRange,
  rangesToMinutes,
  sameRanges,
} from 'utils/lib/utils/scheduleRanges';
import { DOW, ScheduleExtension, ScheduleTimeRange } from 'utils/lib/utils/scheduleUtils';

/**
 * Pure helpers shared by get-provider-schedule-view and save-provider-hours: how a provider schedule's
 * hours resolve for one calendar date, and how a change for one date is written. Dates are ISO "yyyy-MM-dd".
 * A date's change is always a date override, with hours or with none ("Not working"); provider schedules
 * don't use closures.
 */

export const WEEKDAYS: DOW[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export const weekdayOf = (isoDate: string): DOW => WEEKDAYS[DateTime.fromISO(isoDate).weekday - 1];

/** "2026-11-24" → "11/24/2026" (the key format of scheduleOverrides). */
export const toOverrideKey = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat(OVERRIDE_DATE_FORMAT);

/** The date's override was written by copy forward (not changed by hand). */
export const isCopiedDay = (extension: ScheduleExtension, isoDate: string): boolean =>
  !!extension.scheduleOverrides?.[toOverrideKey(isoDate)]?.copiedFrom;

/** The normal-week ranges for a weekday ([] = not working). */
export const normalRangesForWeekday = (extension: ScheduleExtension, weekday: DOW): MinuteRange[] => {
  const day = extension.schedule[weekday];
  return day?.workingDay ? effectiveDayRanges(day) : [];
};

/** The normal-week ranges for the date's weekday. */
export const normalRangesFor = (extension: ScheduleExtension, isoDate: string): MinuteRange[] =>
  normalRangesForWeekday(extension, weekdayOf(isoDate));

export interface ResolvedDay {
  ranges: MinuteRange[];
  changed: boolean;
}

/** Hours for one date: date override (no ranges = not working) → normal week. */
export const resolveDay = (extension: ScheduleExtension, isoDate: string): ResolvedDay => {
  const override = extension.scheduleOverrides?.[toOverrideKey(isoDate)];
  if (override) return { ranges: effectiveDayRanges(override), changed: true };
  return { ranges: normalRangesFor(extension, isoDate), changed: false };
};

/**
 * How many visits a group's own schedule takes at one time on a date: the per-hour count of the date's day
 * (override or normal week) in Admin ("providers"; legacy capacity/4; a day written as ranges counts 1), clipped
 * to the date's ranges and merged where the count repeats.
 */
export const capacityForDate = (extension: ScheduleExtension, isoDate: string): (MinuteRange & { count: number })[] => {
  const { ranges } = resolveDay(extension, isoDate);
  const day = extension.scheduleOverrides?.[toOverrideKey(isoDate)] ?? extension.schedule?.[weekdayOf(isoDate)];
  const out: (MinuteRange & { count: number })[] = [];
  for (const r of ranges) {
    for (let t = r.start; t < r.end; t = Math.floor(t / 60) * 60 + 60) {
      const hour = Math.floor(t / 60);
      const end = Math.min(r.end, (hour + 1) * 60);
      const entry = day?.hours?.find((h) => h.hour === hour);
      const raw = entry ? entry.providers ?? (entry.capacity ?? 0) / 4 : 1;
      if (raw <= 0) continue;
      const count = Math.max(1, Math.floor(raw));
      const last = out[out.length - 1];
      if (last && last.end === t && last.count === count) last.end = end;
      else out.push({ start: t, end, count });
    }
  }
  return out;
};

/** Removes the date's override, so the date follows the normal week again. */
export const resetDate = (extension: ScheduleExtension, isoDate: string): void => {
  const key = toOverrideKey(isoDate);
  if (extension.scheduleOverrides?.[key]) {
    const { [key]: _removed, ...rest } = extension.scheduleOverrides;
    extension.scheduleOverrides = rest;
  }
};

/**
 * Sets one date's hours as a date override; no hours = "Not working". Hours equal to the normal week remove
 * the change instead. `copiedFrom` marks an override written by copy forward.
 */
export const setDateRanges = (
  extension: ScheduleExtension,
  isoDate: string,
  ranges: MinuteRange[],
  copiedFrom?: string
): void => {
  resetDate(extension, isoDate);
  if (sameRanges(ranges, normalRangesFor(extension, isoDate))) return;
  extension.scheduleOverrides = {
    ...(extension.scheduleOverrides ?? {}),
    [toOverrideKey(isoDate)]: { ...makeProviderOverrideDay(ranges), ...(copiedFrom && { copiedFrom }) },
  };
};

export const setNormalWeekday = (extension: ScheduleExtension, weekday: DOW, ranges: MinuteRange[]): void => {
  extension.schedule = { ...extension.schedule, [weekday]: makeProviderScheduleDay(ranges) };
};

export const parseRanges = (ranges: ScheduleTimeRange[]): MinuteRange[] => rangesToMinutes(ranges);
