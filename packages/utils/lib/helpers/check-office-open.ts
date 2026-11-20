import { DateTime } from 'luxon';
import { Closure, OVERRIDE_DATE_FORMAT, Timezone } from '../types/common';
import { getDayRangesInMinutes } from '../utils/scheduleRanges';
import { applyOverridesToDailySchedule, DOW, ScheduleDay, ScheduleExtension } from '../utils/scheduleUtils';

export function isClosureOverride(closures: Closure[], timezone: Timezone, currentDate: DateTime): boolean {
  const result = closures.some((closure) => {
    const { start, end } = closure;
    const closureStart = DateTime.fromFormat(start, OVERRIDE_DATE_FORMAT, { zone: timezone }).startOf('day');
    const currentDay = currentDate.setZone(timezone).startOf('day');
    if (closureStart.valueOf() === currentDay.valueOf()) {
      return true;
    } else if (end) {
      const closureEnd = DateTime.fromFormat(end, OVERRIDE_DATE_FORMAT, { zone: timezone }).startOf('day');
      return currentDay.valueOf() >= closureStart.valueOf() && currentDay.valueOf() <= closureEnd.valueOf();
    }
    return false;
  });
  return result;
}

export function getOpeningTime(
  scheduleDef: ScheduleExtension,
  timezone: Timezone,
  currentDate: DateTime
): DateTime | undefined {
  // get the overridden values for the current date, if any, else get the default values for the current DOW
  const currentHoursOfOperation =
    applyOverridesToDailySchedule({
      dailySchedule: scheduleDef.schedule,
      timezone,
      from: currentDate,
      scheduleOverrides: scheduleDef.scheduleOverrides,
    })?.overriddenDay ?? getHoursForDate(scheduleDef, currentDate);
  if (!currentHoursOfOperation) {
    return undefined;
  }
  if (!currentHoursOfOperation.workingDay) {
    return undefined;
  }
  const ranges = getDayRangesInMinutes(currentHoursOfOperation);
  if (ranges) {
    // 10-minute hours: the day opens at its first range's start.
    return ranges.length ? currentDate.setZone(timezone).startOf('day').plus({ minutes: ranges[0].start }) : undefined;
  }
  return currentDate.setZone(timezone).startOf('day').plus({ hours: currentHoursOfOperation.open });
}

export function getClosingTime(
  scheduleDef: ScheduleExtension,
  timezone: Timezone,
  currentDate: DateTime
): DateTime | undefined {
  // get the overridden values for the current date, if any, else get the default values for the current DOW
  const currentHoursOfOperation =
    applyOverridesToDailySchedule({
      dailySchedule: scheduleDef.schedule,
      timezone,
      from: currentDate,
      scheduleOverrides: scheduleDef.scheduleOverrides,
    })?.overriddenDay ?? getHoursForDate(scheduleDef, currentDate);

  if (!currentHoursOfOperation) {
    return undefined;
  }
  if (!currentHoursOfOperation.workingDay) {
    return undefined;
  }
  const ranges = getDayRangesInMinutes(currentHoursOfOperation);
  if (ranges) {
    // 10-minute hours: the day closes at its last range's end (24:00 = next midnight).
    return ranges.length
      ? currentDate
          .setZone(timezone)
          .startOf('day')
          .plus({ minutes: ranges[ranges.length - 1].end })
      : undefined;
  }
  const formattedClosingTime = currentDate
    .setZone(timezone)
    .startOf('day')
    .plus({ hours: currentHoursOfOperation.close });
  // if time is midnight, add 1 day to closing time
  if (
    formattedClosingTime !== undefined &&
    formattedClosingTime.hour === 0 &&
    formattedClosingTime.minute === 0 &&
    formattedClosingTime.second === 0
  ) {
    return formattedClosingTime.plus({ day: 1 });
  }
  return formattedClosingTime;
}

export function getHoursForDate(scheduleDef: ScheduleExtension, currentDate: DateTime): ScheduleDay | undefined {
  const weekdayLong = currentDate.toLocaleString({ weekday: 'long' }, { locale: 'en-US' }).toLowerCase() as DOW;
  const scheduleDays = scheduleDef.schedule;
  return scheduleDays[weekdayLong];
}

/** False when the day has 10-minute ranges and `timeNow` falls in a gap between them (e.g. lunch). */
const insideTodaysRanges = (scheduleDef: ScheduleExtension, timezone: Timezone, timeNow: DateTime): boolean => {
  const today =
    applyOverridesToDailySchedule({
      dailySchedule: scheduleDef.schedule,
      timezone,
      from: timeNow,
      scheduleOverrides: scheduleDef.scheduleOverrides,
    })?.overriddenDay ?? getHoursForDate(scheduleDef, timeNow);
  const ranges = getDayRangesInMinutes(today);
  if (!ranges) return true;
  const local = timeNow.setZone(timezone);
  const minute = local.hour * 60 + local.minute;
  return ranges.some((r) => minute >= r.start && minute < r.end);
};

export function isWalkinOpen(scheduleDef: ScheduleExtension, timezone: Timezone, timeNow: DateTime): boolean {
  const officeHasClosureOverrideToday = isClosureOverride(scheduleDef.closures ?? [], timezone, timeNow);
  const todayOpeningTime = getOpeningTime(scheduleDef, timezone, timeNow);
  const todayClosingTime = getClosingTime(scheduleDef, timezone, timeNow);
  return (
    todayOpeningTime !== undefined &&
    insideTodaysRanges(scheduleDef, timezone, timeNow) &&
    todayOpeningTime.minus({ minute: 0 }) <= timeNow && // todo: move this onto the schedule json
    (todayClosingTime === undefined || todayClosingTime > timeNow) &&
    !officeHasClosureOverrideToday
  );
}

export function isLocationOpen(scheduleDef: ScheduleExtension, timezone: Timezone, now: DateTime): boolean {
  const nextOpeningDateTime = getOpeningTime(scheduleDef, timezone, now);
  return (
    nextOpeningDateTime !== undefined && !isClosureOverride(scheduleDef.closures ?? [], timezone, nextOpeningDateTime)
  );
}
