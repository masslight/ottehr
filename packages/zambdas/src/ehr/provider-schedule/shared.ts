import { DateTime } from 'luxon';
import { Closure, ClosureType, OVERRIDE_DATE_FORMAT } from 'utils/lib/types/common';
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
 */

export const WEEKDAYS: DOW[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export const weekdayOf = (isoDate: string): DOW => WEEKDAYS[DateTime.fromISO(isoDate).weekday - 1];

/** "2026-11-24" → "11/24/2026" (the key format of scheduleOverrides and closures). */
export const toOverrideKey = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat(OVERRIDE_DATE_FORMAT);

const closureToIso = (value: string): string | undefined => {
  const parsed = DateTime.fromFormat(value, OVERRIDE_DATE_FORMAT);
  return parsed.isValid ? parsed.toISODate() ?? undefined : undefined;
};

const closureCovers = (closure: Closure, isoDate: string): boolean => {
  const start = closureToIso(closure.start);
  if (!start) return false;
  if (closure.type === ClosureType.Period) {
    const end = closureToIso(closure.end);
    return !!end && isoDate >= start && isoDate <= end;
  }
  return isoDate === start;
};

/** A Closed Date entered in Admin covers the date (Edit hours can't change it). */
export const hasClosedDate = (extension: ScheduleExtension, isoDate: string): boolean =>
  (extension.closures ?? []).some((c) => !c.notWorking && closureCovers(c, isoDate));

const isNotWorkingClosureFor = (closure: Closure, isoDate: string): boolean =>
  closure.notWorking === true && closure.type === ClosureType.OneDay && closureCovers(closure, isoDate);

/** The date is set to "Not working" from Edit hours (a one-day change, not an Admin Closed Date). */
export const isNotWorkingChange = (extension: ScheduleExtension, isoDate: string): boolean =>
  (extension.closures ?? []).some((c) => isNotWorkingClosureFor(c, isoDate));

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
  closedDate: boolean;
  changed: boolean;
}

/** Hours for one date: Closed Date → "Not working" change → date override → normal week. */
export const resolveDay = (extension: ScheduleExtension, isoDate: string): ResolvedDay => {
  if (hasClosedDate(extension, isoDate)) return { ranges: [], closedDate: true, changed: false };
  if (isNotWorkingChange(extension, isoDate)) {
    return { ranges: [], closedDate: false, changed: true };
  }
  const override = extension.scheduleOverrides?.[toOverrideKey(isoDate)];
  if (override) return { ranges: effectiveDayRanges(override), closedDate: false, changed: true };
  return { ranges: normalRangesFor(extension, isoDate), closedDate: false, changed: false };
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

/** Removes the date's override and "Not working" closure, so the date follows the normal week again. */
export const resetDate = (extension: ScheduleExtension, isoDate: string): void => {
  const key = toOverrideKey(isoDate);
  if (extension.scheduleOverrides?.[key]) {
    const { [key]: _removed, ...rest } = extension.scheduleOverrides;
    extension.scheduleOverrides = rest;
  }
  extension.closures = (extension.closures ?? []).filter((c) => !isNotWorkingClosureFor(c, isoDate));
};

/**
 * Sets one date's hours: a date override, or for no hours a one-day "Not working" closure (an override can't
 * say "off"). Hours equal to the normal week remove the change instead. `copiedFrom` marks an override written
 * by copy forward.
 */
export const setDateRanges = (
  extension: ScheduleExtension,
  isoDate: string,
  ranges: MinuteRange[],
  copiedFrom?: string
): void => {
  resetDate(extension, isoDate);
  if (sameRanges(ranges, normalRangesFor(extension, isoDate))) return;
  if (ranges.length === 0) {
    extension.closures = [
      ...(extension.closures ?? []),
      { type: ClosureType.OneDay, start: toOverrideKey(isoDate), end: '', notWorking: true },
    ];
    return;
  }
  extension.scheduleOverrides = {
    ...(extension.scheduleOverrides ?? {}),
    [toOverrideKey(isoDate)]: { ...makeProviderOverrideDay(ranges), ...(copiedFrom && { copiedFrom }) },
  };
};

export const setNormalWeekday = (extension: ScheduleExtension, weekday: DOW, ranges: MinuteRange[]): void => {
  extension.schedule = { ...extension.schedule, [weekday]: makeProviderScheduleDay(ranges) };
};

export const parseRanges = (ranges: ScheduleTimeRange[]): MinuteRange[] => rangesToMinutes(ranges);
