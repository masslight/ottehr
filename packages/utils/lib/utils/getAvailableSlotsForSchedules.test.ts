import Oystehr from '@oystehr/sdk';
import { PractitionerRole, Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { SCHEDULE_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from '../fhir/constants';
import { makeProviderScheduleDay } from './scheduleRanges';
import { DailySchedule, getAvailableSlotsForSchedules, ScheduleDay } from './scheduleUtils';

const TZ = 'America/New_York';
// Far-future Monday so "drop past starts" never interferes.
const DAY = DateTime.fromISO('2030-01-07', { zone: TZ }).startOf('day');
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

const makeSchedule = (id: string, prId: string, day: ScheduleDay): Schedule => ({
  resourceType: 'Schedule',
  id,
  actor: [{ reference: `PractitionerRole/${prId}` }],
  extension: [
    {
      url: SCHEDULE_EXTENSION_URL,
      valueString: JSON.stringify({ schedule: allWeek(day), scheduleOverrides: {}, closures: [] }),
    },
    { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
  ],
});

const makeRole = (id: string, practitionerId: string): PractitionerRole => ({
  resourceType: 'PractitionerRole',
  id,
  practitioner: { reference: `Practitioner/${practitionerId}` },
  location: [{ reference: 'Location/loc-1' }],
});

const busyAt = (scheduleId: string, hour: number, minutes = 15): Slot => ({
  resourceType: 'Slot',
  id: `busy-${scheduleId}-${hour}`,
  status: 'busy',
  schedule: { reference: `Schedule/${scheduleId}` },
  start: DAY.plus({ hours: hour }).toISO()!,
  end: DAY.plus({ hours: hour, minutes }).toISO()!,
});

type Params = { name: string; value: string }[];

/** Answers the three searches slot vending makes: Slot by schedule, Schedule by _id, PractitionerRole by practitioner. */
const makeFakeOystehr = (data: { schedules: Schedule[]; roles: PractitionerRole[]; slots: Slot[] }): Oystehr => {
  const param = (params: Params, name: string): string | undefined => params.find((p) => p.name === name)?.value;
  return {
    fhir: {
      search: async ({ resourceType, params }: { resourceType: string; params: Params }) => {
        let result: unknown[] = [];
        if (resourceType === 'Slot') {
          const scheduleRefs = (param(params, 'schedule') ?? '').split(',');
          const statuses = (param(params, 'status') ?? '').split(',');
          result = data.slots.filter(
            (s) => scheduleRefs.includes(s.schedule.reference ?? '') && statuses.includes(s.status)
          );
        } else if (resourceType === 'Schedule') {
          const schedule = data.schedules.find((s) => s.id === param(params, '_id'));
          const role = data.roles.find((r) => schedule?.actor?.[0]?.reference === `PractitionerRole/${r.id}`);
          result = [schedule, role].filter(Boolean);
        } else if (resourceType === 'PractitionerRole') {
          const roles = data.roles.filter((r) => r.practitioner?.reference === param(params, 'practitioner'));
          const schedules = data.schedules.filter((s) =>
            roles.some((r) => s.actor?.[0]?.reference === `PractitionerRole/${r.id}`)
          );
          result = [...roles, ...schedules];
        }
        return { unbundle: () => result };
      },
    },
  } as unknown as Oystehr;
};

const startTimes = (items: { slot: Slot }[]): string[] =>
  items.map((i) => DateTime.fromISO(i.slot.start).setZone(TZ).toFormat('HH:mm'));

const NINE_TO_TEN = makeProviderScheduleDay([{ start: H(9), end: H(10) }]);

describe('A16: default (multi-day) list counts busy time on the provider’s other schedules', () => {
  // Dr P has two schedules at one location (e.g. "Sick + follow-up" and "Well"); 9:00 is booked on S2.
  const roles = [makeRole('pr-1', 'dr-p'), makeRole('pr-2', 'dr-p')];
  const s1 = makeSchedule('s1', 'pr-1', NINE_TO_TEN);
  const s2 = makeSchedule('s2', 'pr-2', NINE_TO_TEN);
  const oystehr = makeFakeOystehr({ schedules: [s1, s2], roles, slots: [busyAt('s2', 9)] });

  it('date-picked list hides 9:00 on S1', async () => {
    const { availableSlots } = await getAvailableSlotsForSchedules(
      {
        now: DAY,
        scheduleList: [{ schedule: s1, owner: roles[0] }],
        selectedDate: DAY.toISODate()!,
        slotLengthMinutes: 15,
      },
      oystehr
    );
    expect(startTimes(availableSlots)).toEqual(['09:20', '09:30', '09:40']);
  });

  it('default 2-day list hides 9:00 on S1 too', async () => {
    const { availableSlots } = await getAvailableSlotsForSchedules(
      { now: DAY, scheduleList: [{ schedule: s1, owner: roles[0] }], numDays: 1, slotLengthMinutes: 15 },
      oystehr
    );
    expect(startTimes(availableSlots)).toEqual(['09:20', '09:30', '09:40']);
  });
});

describe('groups keep summing with 10-minute ranges (pools-providers)', () => {
  it('two members on at 9:00 make 9:00 bookable twice', async () => {
    const roles = [makeRole('pr-a', 'dr-a'), makeRole('pr-b', 'dr-b')];
    const sa = makeSchedule('sa', 'pr-a', NINE_TO_TEN);
    const sb = makeSchedule('sb', 'pr-b', NINE_TO_TEN);
    const slots: Slot[] = [];
    const oystehr = makeFakeOystehr({ schedules: [sa, sb], roles, slots });
    const scheduleList = [
      { schedule: sa, owner: roles[0] },
      { schedule: sb, owner: roles[1] },
    ];
    const nineOffered = async (): Promise<Slot | undefined> => {
      const { availableSlots } = await getAvailableSlotsForSchedules(
        { now: DAY, scheduleList, numDays: 1, slotLengthMinutes: 15 },
        oystehr
      );
      return availableSlots.find((i) => DateTime.fromISO(i.slot.start).setZone(TZ).toFormat('HH:mm') === '09:00')?.slot;
    };

    const first = await nineOffered();
    expect(first).toBeDefined();
    slots.push({ ...first!, id: 'booked-1', status: 'busy' });

    const second = await nineOffered();
    expect(second).toBeDefined();
    expect(second!.schedule.reference).not.toBe(first!.schedule.reference);
    slots.push({ ...second!, id: 'booked-2', status: 'busy' });

    expect(await nineOffered()).toBeUndefined();
  });
});
