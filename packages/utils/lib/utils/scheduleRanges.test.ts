import { Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { SCHEDULE_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from '../fhir/constants';
import { ClosureType } from '../types/common';
import {
  effectiveDayRanges,
  legacyDayToRanges,
  legacyHoursFromRanges,
  makeProviderOverrideDay,
  makeProviderScheduleDay,
  MinuteRange,
  validateScheduleRanges,
} from './scheduleRanges';
import {
  BLANK_PROVIDER_SCHEDULE_JSON_TEMPLATE,
  Capacity,
  DailySchedule,
  getAvailableSlots,
  HourOfDay,
  ScheduleDay,
  ScheduleExtension,
  slotAvailableAgainstBusy,
} from './scheduleUtils';

const TZ = 'America/New_York';
const MONDAY = '2025-01-06';
const DAY_START = DateTime.fromISO(MONDAY, { zone: TZ }).startOf('day');
const H = (h: number, m = 0): number => h * 60 + m;

const notWorking: ScheduleDay = makeProviderScheduleDay([]);
const week = (monday: ScheduleDay): DailySchedule => ({
  monday,
  tuesday: notWorking,
  wednesday: notWorking,
  thursday: notWorking,
  friday: notWorking,
  saturday: notWorking,
  sunday: notWorking,
});

const makeSchedule = (
  actor: string,
  extension: Partial<ScheduleExtension> & { schedule: DailySchedule }
): Schedule => ({
  resourceType: 'Schedule',
  id: 'sched-1',
  actor: [{ reference: actor }],
  extension: [
    {
      url: SCHEDULE_EXTENSION_URL,
      valueString: JSON.stringify({ scheduleOverrides: {}, closures: [], ...extension }),
    },
    { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
  ],
});

const times = (isoList: string[]): string[] =>
  isoList.map((iso) => DateTime.fromISO(iso).setZone(TZ).toFormat('HH:mm'));

const every = (fromMin: number, toMinExclusive: number, step: number): string[] => {
  const out: string[] = [];
  for (let m = fromMin; m < toMinExclusive; m += step) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  return out;
};

const legacyDay = (open: number, close: number, capacityFor: (hour: number) => Partial<Capacity>): ScheduleDay => {
  const hours: Capacity[] = [];
  for (let h = open; h < close; h++) hours.push({ hour: h as HourOfDay, capacity: 0, ...capacityFor(h) });
  return {
    open: open as HourOfDay,
    close: close as HourOfDay,
    openingBuffer: 0,
    closingBuffer: 0,
    workingDay: true,
    hours,
  };
};

const PRIMARY_CARE_DAY: MinuteRange[] = [
  { start: H(8, 30), end: H(12) },
  { start: H(13, 50), end: H(16, 30) },
];

describe('provider (PractitionerRole) schedule with ranges', () => {
  it('offers one booking per start inside the ranges and nothing in the gap (10-min service)', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
    });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 10 });
    expect(times(result)).toEqual([...every(H(8, 30), H(12), 10), ...every(H(13, 50), H(16, 30), 10)]);
  });

  it('keeps only slots lying fully inside one range (30-min service, default cadence)', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
    });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 30 });
    // Starts every 10 minutes; 11:30 and 16:00 are the last that fit; 11:40 and 13:30 (would run into the gap) do not.
    expect(times(result)).toEqual([...every(H(8, 30), H(11, 40), 10), ...every(H(13, 50), H(16, 10), 10)]);
  });

  it('a 20-min service with a 10-min Cadence offers 8:30 and 1:50 (and the staff check accepts them)', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
    });
    const result = times(
      getAvailableSlots({
        now: DAY_START,
        numDays: 1,
        schedule,
        busySlots: [],
        slotLengthMinutes: 20,
        cadenceMinutes: 10,
      })
    );
    expect(result.slice(0, 3)).toEqual(['08:30', '08:40', '08:50']);
    expect(result).toContain('13:50');
    expect(result).not.toContain('11:50'); // would run into the gap
    for (const [hour, minute] of [
      [8, 30],
      [13, 50],
    ]) {
      const start = DAY_START.plus({ hours: hour, minutes: minute });
      const slot: Slot = {
        resourceType: 'Slot',
        status: 'busy',
        schedule: { reference: 'Schedule/sched-1' },
        start: start.toISO()!,
        end: start.plus({ minutes: 20 }).toISO()!,
      };
      expect(slotAvailableAgainstBusy({ slot, schedule, busySlots: [], cadenceMinutes: 10 })).toBe(true);
    }
  });

  it('a 20-min service on Default Cadence starts every 10 minutes: 8:30 and 1:50 offered, staff check accepts 8:30', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
    });
    const result = times(
      getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 20 })
    );
    expect(result).toEqual([...every(H(8, 30), H(11, 50), 10), ...every(H(13, 50), H(16, 20), 10)]);
    const start = DAY_START.plus({ hours: 8, minutes: 30 });
    const slot: Slot = {
      resourceType: 'Slot',
      status: 'busy',
      schedule: { reference: 'Schedule/sched-1' },
      start: start.toISO()!,
      end: start.plus({ minutes: 20 }).toISO()!,
    };
    expect(slotAvailableAgainstBusy({ slot, schedule, busySlots: [] })).toBe(true);
  });

  it('a 15-min service on Default Cadence fills a full 8–2 day with 24 back-to-back visits (no holes)', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay([{ start: H(8), end: H(14) }])),
    });
    const busySlots: Slot[] = [];
    for (let i = 0; i < 100; i++) {
      const offered = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots, slotLengthMinutes: 15 });
      if (!offered.length) break;
      const start = DateTime.fromISO(offered[0]);
      busySlots.push({
        resourceType: 'Slot',
        id: `b${i}`,
        status: 'busy',
        schedule: { reference: 'Schedule/sched-1' },
        start: start.toISO()!,
        end: start.plus({ minutes: 15 }).toISO()!,
      });
    }
    expect(times(busySlots.map((s) => s.start))).toEqual(every(H(8), H(14), 15));
  });

  it('an explicit Cadence still wins over the 10-minute step', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
    });
    const result = times(
      getAvailableSlots({
        now: DAY_START,
        numDays: 1,
        schedule,
        busySlots: [],
        slotLengthMinutes: 20,
        cadenceMinutes: 20,
      })
    );
    expect(result.slice(0, 2)).toEqual(['08:40', '09:00']);
    expect(result).not.toContain('13:50');
  });

  it('uses capacity 1 and ignores the per-hour table when ranges exist', () => {
    const day = makeProviderScheduleDay([{ start: H(9), end: H(10) }]);
    day.hours = [{ hour: 9, capacity: 8, providers: 2 }];
    const schedule = makeSchedule('PractitionerRole/pr-1', { schedule: week(day) });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 15 });
    expect(result).toHaveLength(4);
    expect(new Set(result).size).toBe(4);
  });

  it('a 30-min booking at 9:00 hides 9:00, 9:10 and 9:20 on a 10-min cadence', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay([{ start: H(9), end: H(10) }])),
    });
    const busy: Slot = {
      resourceType: 'Slot',
      status: 'busy',
      schedule: { reference: 'Schedule/sched-1' },
      start: DAY_START.plus({ hours: 9 }).toISO()!,
      end: DAY_START.plus({ hours: 9, minutes: 30 }).toISO()!,
    };
    const result = getAvailableSlots({
      now: DAY_START,
      numDays: 1,
      schedule,
      busySlots: [busy],
      slotLengthMinutes: 10,
      cadenceMinutes: 10,
    });
    expect(times(result)).toEqual(['09:30', '09:40', '09:50']);
  });

  it('honours buffers at the range edges (derived legacy fields) and drops slots before the first start', () => {
    const day = makeProviderScheduleDay([{ start: H(8, 30), end: H(11, 40) }]);
    expect(day).toMatchObject({ open: 8, openingBuffer: 30, close: 12, closingBuffer: 20 });
    const schedule = makeSchedule('PractitionerRole/pr-1', { schedule: week(day) });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 20 });
    expect(times(result)).toEqual(every(H(8, 30), H(11, 30), 10));
  });

  it('range edges still apply when stored legacy buffers are 0', () => {
    const day = {
      ...makeProviderScheduleDay([{ start: H(8, 30), end: H(9, 30) }]),
      openingBuffer: 0,
      closingBuffer: 0,
    };
    const schedule = makeSchedule('PractitionerRole/pr-1', { schedule: week(day) });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 15 });
    expect(times(result)).toEqual(['08:30', '08:45', '09:00', '09:15']);
  });

  it('reads date overrides with ranges, and a Closed Date gives nothing', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
      scheduleOverrides: { '1/6/2025': makeProviderOverrideDay([{ start: H(13), end: H(14) }]) },
    });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 30 });
    expect(times(result)).toEqual(['13:00', '13:10', '13:20', '13:30']);

    const closed = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(makeProviderScheduleDay(PRIMARY_CARE_DAY)),
      scheduleOverrides: { '1/6/2025': makeProviderOverrideDay([{ start: H(13), end: H(14) }]) },
      closures: [{ type: ClosureType.OneDay, start: '1/6/2025', end: '' }],
    });
    expect(
      getAvailableSlots({ now: DAY_START, numDays: 1, schedule: closed, busySlots: [], slotLengthMinutes: 30 })
    ).toEqual([]);
  });

  it('an override with ranges works on a weekday that is normally not working', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: { ...week(notWorking) },
      scheduleOverrides: { '1/6/2025': makeProviderOverrideDay([{ start: H(9), end: H(9, 30) }]) },
    });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 10 });
    expect(times(result)).toEqual(['09:00', '09:10', '09:20']);
  });

  it('a legacy provider schedule without ranges behaves as before (capacity table honoured, incl. 2)', () => {
    const schedule = makeSchedule('PractitionerRole/pr-1', {
      schedule: week(legacyDay(9, 10, () => ({ providers: 2, capacity: 8 }))),
    });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 15 });
    expect(times(result)).toEqual(['09:00', '09:15', '09:30', '09:45']);
    // two bookings per start: a busy 9:00 leaves 9:00 on offer
    const busy: Slot = {
      resourceType: 'Slot',
      status: 'busy',
      schedule: { reference: 'Schedule/sched-1' },
      start: DAY_START.plus({ hours: 9 }).toISO()!,
      end: DAY_START.plus({ hours: 9, minutes: 15 }).toISO()!,
    };
    const after = getAvailableSlots({
      now: DAY_START,
      numDays: 1,
      schedule,
      busySlots: [busy],
      slotLengthMinutes: 15,
    });
    expect(times(after)).toContain('09:00');
  });
});

describe('location schedules', () => {
  it('without ranges are unchanged ("Available Pre-book Slots" 4 per hour, 15-min)', () => {
    const schedule = makeSchedule('Location/loc-1', { schedule: week(legacyDay(9, 12, () => ({ prebookSlots: 4 }))) });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 15 });
    expect(times(result)).toEqual(every(H(9), H(12), 15));
    const thirty = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 30 });
    // 4 per hour with a 30-min service = 2 at :00 and 2 at :30 (capacity map), listed once per start
    expect(times(thirty)).toEqual(every(H(9), H(12), 30));
  });

  it('with ranges keep the Default Cadence grid (20-min service)', () => {
    const day: ScheduleDay = {
      ...legacyDay(8, 12, () => ({ prebookSlots: 3 })),
      ...legacyHoursFromRanges([{ start: H(8, 30), end: H(12) }]),
      ranges: [{ start: '08:30', end: '12:00' }],
    };
    const schedule = makeSchedule('Location/loc-1', { schedule: week(day) });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 20 });
    expect(times(result)).toEqual(every(H(8, 40), H(12), 20));
  });

  it('with ranges keep their capacity table and only offer slots inside the ranges', () => {
    const day: ScheduleDay = {
      ...legacyDay(9, 11, () => ({ prebookSlots: 8 })),
      ...legacyHoursFromRanges([{ start: H(9, 30), end: H(10, 30) }]),
      ranges: [{ start: '09:30', end: '10:30' }],
    };
    const schedule = makeSchedule('Location/loc-1', { schedule: week(day) });
    const result = getAvailableSlots({ now: DAY_START, numDays: 1, schedule, busySlots: [], slotLengthMinutes: 15 });
    expect(times(result)).toEqual(['09:30', '09:45', '10:00', '10:15']);
    // capacity 2 per start from the table: one busy 9:30 still leaves 9:30
    const busy: Slot = {
      resourceType: 'Slot',
      status: 'busy',
      schedule: { reference: 'Schedule/sched-1' },
      start: DAY_START.plus({ hours: 9, minutes: 30 }).toISO()!,
      end: DAY_START.plus({ hours: 9, minutes: 45 }).toISO()!,
    };
    const after = getAvailableSlots({
      now: DAY_START,
      numDays: 1,
      schedule,
      busySlots: [busy],
      slotLengthMinutes: 15,
    });
    expect(times(after)).toContain('09:30');
  });
});

describe('range helpers', () => {
  it('validates 10-minute steps, order and overlaps', () => {
    expect(validateScheduleRanges([{ start: '08:30', end: '12:00' }])).toBeUndefined();
    expect(validateScheduleRanges([{ start: '08:35', end: '12:00' }])).toBe(
      'minutes must be 00, 10, 20, 30, 40 or 50.'
    );
    expect(validateScheduleRanges([{ start: '12:00', end: '08:30' }])).toMatch(/end after/);
    expect(
      validateScheduleRanges([
        { start: '08:30', end: '12:00' },
        { start: '11:50', end: '13:00' },
      ])
    ).toMatch(/overlap/);
    expect(validateScheduleRanges([{ start: '8:30', end: '12:00' }])).toMatch(/HH:mm/);
    expect(validateScheduleRanges([{ start: '23:00', end: '24:00' }])).toBeUndefined();
    expect(validateScheduleRanges([{ start: '23:00', end: '24:10' }])).toMatch(/HH:mm/);
    expect(validateScheduleRanges('x')).toMatch(/array/);
  });

  it('derives working ranges from a legacy day (capacity > 0 = working)', () => {
    const day = { ...legacyDay(8, 17, (h) => ({ providers: h === 12 ? 0 : 1 })), openingBuffer: 30 };
    expect(legacyDayToRanges(day)).toEqual([
      { start: H(8, 30), end: H(12) },
      { start: H(13), end: H(17) },
    ]);
    expect(effectiveDayRanges(makeProviderScheduleDay(PRIMARY_CARE_DAY))).toEqual(PRIMARY_CARE_DAY);
  });
});

describe('new provider schedule template (A2)', () => {
  it('is not working every day and offers no times', () => {
    const days = Object.values(BLANK_PROVIDER_SCHEDULE_JSON_TEMPLATE.schedule);
    expect(days).toHaveLength(7);
    expect(days.every((d) => d.workingDay === false)).toBe(true);
    const schedule = makeSchedule('PractitionerRole/pr-1', BLANK_PROVIDER_SCHEDULE_JSON_TEMPLATE);
    expect(getAvailableSlots({ now: DAY_START, numDays: 7, schedule, busySlots: [], slotLengthMinutes: 15 })).toEqual(
      []
    );
  });
});
