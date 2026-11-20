import { Schedule } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { SCHEDULE_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from '../fhir/constants';
import { getHoursOfOperationForToday } from '../fhir/location';
import { makeProviderOverrideDay, makeProviderScheduleDay } from '../utils/scheduleRanges';
import { DailySchedule, ScheduleDay, ScheduleExtension } from '../utils/scheduleUtils';
import { getClosingTime, getOpeningTime, isWalkinOpen } from './check-office-open';

const TZ = 'America/New_York';
const H = (h: number, m = 0): number => h * 60 + m;
const allWeek = (day: ScheduleDay): DailySchedule => ({
  monday: day,
  tuesday: day,
  wednesday: day,
  thursday: day,
  friday: day,
  saturday: day,
  sunday: day,
});
const DAY = makeProviderScheduleDay([
  { start: H(8, 30), end: H(12) },
  { start: H(13, 50), end: H(16, 30) },
]);
const extension: ScheduleExtension = { schedule: allWeek(DAY), scheduleOverrides: {}, closures: [] };
const MONDAY = DateTime.fromISO('2025-01-06', { zone: TZ });

describe('opening/closing time with ranges', () => {
  it('opens at the first range start and closes at the last range end', () => {
    expect(getOpeningTime(extension, TZ, MONDAY.set({ hour: 10 }))?.toFormat('HH:mm')).toBe('08:30');
    expect(getClosingTime(extension, TZ, MONDAY.set({ hour: 10 }))?.toFormat('HH:mm')).toBe('16:30');
  });

  it('a walk-in cannot check in at 8:15 when the day starts at 8:30', () => {
    expect(isWalkinOpen(extension, TZ, MONDAY.set({ hour: 8, minute: 15 }))).toBe(false);
    expect(isWalkinOpen(extension, TZ, MONDAY.set({ hour: 8, minute: 40 }))).toBe(true);
    expect(isWalkinOpen(extension, TZ, MONDAY.set({ hour: 16, minute: 40 }))).toBe(false);
  });

  it('a walk-in cannot check in during the gap between ranges (lunch)', () => {
    expect(isWalkinOpen(extension, TZ, MONDAY.set({ hour: 12, minute: 30 }))).toBe(false);
    expect(isWalkinOpen(extension, TZ, MONDAY.set({ hour: 13, minute: 40 }))).toBe(false);
    expect(isWalkinOpen(extension, TZ, MONDAY.set({ hour: 13, minute: 50 }))).toBe(true);
  });

  it('reads the ranges of a date override', () => {
    const withOverride: ScheduleExtension = {
      ...extension,
      scheduleOverrides: { '1/6/2025': makeProviderOverrideDay([{ start: H(9, 10), end: H(11, 50) }]) },
    };
    expect(getOpeningTime(withOverride, TZ, MONDAY.set({ hour: 10 }))?.toFormat('HH:mm')).toBe('09:10');
    expect(getClosingTime(withOverride, TZ, MONDAY.set({ hour: 10 }))?.toFormat('HH:mm')).toBe('11:50');
  });
});

describe("Today's hours with ranges", () => {
  it('shows first start to last end', () => {
    const schedule: Schedule = {
      resourceType: 'Schedule',
      id: 's1',
      actor: [{ reference: 'PractitionerRole/pr-1' }],
      extension: [
        { url: SCHEDULE_EXTENSION_URL, valueString: JSON.stringify(extension) },
        { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
      ],
    };
    const hours = getHoursOfOperationForToday(schedule);
    expect(hours && DateTime.fromISO(hours.open).setZone(TZ).toFormat('HH:mm')).toBe('08:30');
    expect(hours && DateTime.fromISO(hours.close).setZone(TZ).toFormat('HH:mm')).toBe('16:30');
  });
});
