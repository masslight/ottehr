import { APIGatewayProxyResult } from 'aws-lambda';
import { FhirResource, HealthcareService, Location, PractitionerRole, Schedule } from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  SCHEDULE_AT_LOCATION_EXTENSION_URL,
  SCHEDULE_EXTENSION_URL,
  SCHEDULE_STRATEGY_SYSTEM,
  SLUG_SYSTEM,
  TIMEZONE_EXTENSION_URL,
} from 'utils/lib/fhir/constants';
import { GetScheduleResponse } from 'utils/lib/types/data/get-schedule.types';
import { getSlotAtLocationId, ScheduleDay } from 'utils/lib/utils/scheduleUtils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

// get-schedule (patient booking) for a group that books on its own schedule, with the FHIR server
// faked: which schedules are offered at an office, and which office each time is booked at.

type Params = { name: string; value: string }[];
const { store, getSchedules } = vi.hoisted(() => ({
  store: { locations: [] as FhirResource[] },
  getSchedules: vi.fn(),
}));
const param = (params: Params, name: string): string | undefined => params.find((p) => p.name === name)?.value;
const search = vi.fn(async ({ resourceType, params }: { resourceType: string; params: Params }) => {
  let result: FhirResource[] = [];
  if (resourceType === 'Location') {
    const ids = param(params, '_id')?.split(',');
    const identifier = param(params, 'identifier');
    result = (store.locations as Location[]).filter(
      (loc) =>
        loc.status !== 'inactive' &&
        (ids ? ids.includes(loc.id!) : loc.identifier?.some((i) => `${i.system}|${i.value}` === identifier) ?? false)
    );
  }
  return { entry: result.map((resource) => ({ resource })), total: result.length, unbundle: () => result };
});
const get = vi.fn(async ({ id }: { id: string }) => store.locations.find((r) => r.id === id));

vi.mock('../../src/shared/fhir', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSchedules,
}));
vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token: vi.fn().mockResolvedValue('m2m-token') }));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: vi.fn(() => ({ fhir: { search, get } })),
}));
vi.mock('@sentry/node-core/light', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  init: vi.fn(),
  isInitialized: vi.fn(() => true),
  setTag: vi.fn(),
  setTags: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

import { index as getScheduleRaw } from '../../src/patient/get-schedule/index';

const getSchedule = getScheduleRaw as unknown as (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const TZ = 'America/New_York';
const MONDAY = DateTime.now().setZone(TZ).startOf('week').plus({ weeks: 1 });
const NORTHSIDE = '00000000-0000-4000-8000-0000000000a1';
const RIVERSIDE = '00000000-0000-4000-8000-0000000000a2';
const office = (id: string, slug: string, status: Location['status'] = 'active'): Location => ({
  resourceType: 'Location',
  id,
  status,
  name: slug,
  identifier: [{ system: SLUG_SYSTEM, value: slug }],
});
const hours = (open: number, close: number): ScheduleDay => ({
  open: open as ScheduleDay['open'],
  close: close as ScheduleDay['close'],
  openingBuffer: 0,
  closingBuffer: 0,
  workingDay: true,
  hours: Array.from({ length: close - open }, (_, i) => ({
    hour: (open + i) as ScheduleDay['hours'][number]['hour'],
    capacity: 2,
  })),
});
const schedule = (id: string, day: ScheduleDay, atLocationId?: string): Schedule => {
  const offDay: ScheduleDay = { ...day, workingDay: false, hours: [] };
  const week = Object.fromEntries(
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [
      d,
      d === 'monday' ? day : offDay,
    ])
  );
  return {
    resourceType: 'Schedule',
    id,
    actor: [{ reference: 'HealthcareService/nurse' }],
    extension: [
      {
        url: SCHEDULE_EXTENSION_URL,
        valueString: JSON.stringify({ schedule: week, scheduleOverrides: {}, closures: [] }),
      },
      { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
      ...(atLocationId
        ? [{ url: SCHEDULE_AT_LOCATION_EXTENSION_URL, valueReference: { reference: `Location/${atLocationId}` } }]
        : []),
    ],
  };
};
const nurseGroup = (...locationIds: string[]): HealthcareService => ({
  resourceType: 'HealthcareService',
  id: 'nurse',
  name: 'Nurse visits',
  identifier: [{ system: SLUG_SYSTEM, value: 'Nurse-visits' }],
  characteristic: [{ coding: [{ system: SCHEDULE_STRATEGY_SYSTEM, code: 'owns' }] }],
  location: locationIds.map((id) => ({ reference: `Location/${id}` })),
});
const seed = (owner: HealthcareService | PractitionerRole, schedules: Schedule[]): void => {
  getSchedules.mockResolvedValue({
    scheduleList: schedules.map((s) => ({ schedule: s, owner })),
    metadata: { type: owner.resourceType === 'HealthcareService' ? 'group' : 'provider', strategy: 'owns' },
    rootScheduleOwner: owner,
  });
};
/** "HH:mm Schedule/<id> @ <office id or none>" for each offered time. */
const book = async (
  body: Record<string, unknown>
): Promise<{ statusCode: number; times: string[]; response: GetScheduleResponse }> => {
  const result = await getSchedule({
    body: JSON.stringify({ slug: 'Nurse-visits', scheduleType: 'group', selectedDate: MONDAY.toISODate(), ...body }),
    secrets: { ENVIRONMENT: 'local', IN_PERSON_PREBOOK_DISPLAY_TOMORROW_SLOTS_AT_HOUR: '0' },
  } as unknown as ZambdaInput);
  const response = JSON.parse(result.body) as GetScheduleResponse;
  const times = (response.available ?? []).map(
    ({ slot }) =>
      `${DateTime.fromISO(slot.start).setZone(TZ).toFormat('HH:mm')} ${slot.schedule.reference} @ ${
        getSlotAtLocationId(slot) ?? 'none'
      }`
  );
  return { statusCode: result.statusCode, times, response };
};

beforeEach(() => {
  vi.clearAllMocks();
  store.locations = [office(NORTHSIDE, 'northside'), office(RIVERSIDE, 'riverside')];
});

describe("get-schedule: a group's own schedules at two offices", () => {
  const twoSchedules = (): Schedule[] => [
    schedule('nurse-northside', hours(8, 10), NORTHSIDE),
    schedule('nurse-riverside', hours(13, 15), RIVERSIDE),
  ];

  it("at Northside offers only the Northside schedule's hours, booked at Northside", async () => {
    seed(nurseGroup(NORTHSIDE, RIVERSIDE), twoSchedules());
    const { statusCode, times } = await book({ atLocationSlug: 'northside' });
    expect(statusCode).toBe(200);
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((t) => t.endsWith(`Schedule/nurse-northside @ ${NORTHSIDE}`))).toBe(true);
  });

  it("at Riverside offers only the Riverside schedule's hours", async () => {
    seed(nurseGroup(NORTHSIDE, RIVERSIDE), twoSchedules());
    const { times } = await book({ atLocationSlug: 'riverside' });
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((t) => t.endsWith(`Schedule/nurse-riverside @ ${RIVERSIDE}`))).toBe(true);
  });

  it('a schedule made before offices were stored is at every office the group lists, as before', async () => {
    seed(nurseGroup(NORTHSIDE, RIVERSIDE), [schedule('nurse-legacy', hours(8, 10))]);
    const { times } = await book({ atLocationSlug: 'riverside' });
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((t) => t.endsWith(`Schedule/nurse-legacy @ ${RIVERSIDE}`))).toBe(true);
  });
});

describe("get-schedule: a group's own schedule books at the group's office", () => {
  const offices = (times: string[]): string[] => [...new Set(times.map((t) => t.split(' @ ')[1]))];

  it('the group link with one office tags every time with that office', async () => {
    // The reported bug: visits booked through the link got no Location, so the Tracking Board never
    // showed them.
    seed(nurseGroup(NORTHSIDE), [schedule('nurse-legacy', hours(8, 10))]);
    const { statusCode, times, response } = await book({});
    expect(statusCode).toBe(200);
    expect(times.length).toBeGreaterThan(0);
    expect(offices(times)).toEqual([NORTHSIDE]);
    expect(response.location?.name).toBe('northside');
  });

  it("uses the schedule's own office when the group lists more", async () => {
    seed(nurseGroup(NORTHSIDE, RIVERSIDE), [schedule('nurse-riverside', hours(13, 15), RIVERSIDE)]);
    const { times, response } = await book({});
    expect(response.pickableLocations).toBeUndefined();
    expect(offices(times)).toEqual([RIVERSIDE]);
  });

  it('asks the patient to pick an office when the group books at two', async () => {
    seed(nurseGroup(NORTHSIDE, RIVERSIDE), [
      schedule('nurse-northside', hours(8, 10), NORTHSIDE),
      schedule('nurse-riverside', hours(13, 15), RIVERSIDE),
    ]);
    const { statusCode, times, response } = await book({});
    expect(statusCode).toBe(200);
    expect(times).toEqual([]);
    expect(response.pickableLocations?.map((p) => p.slug)).toEqual(['northside', 'riverside']);
  });

  it("never offers a deactivated office's schedule under the other office", async () => {
    store.locations = [office(NORTHSIDE, 'northside'), office(RIVERSIDE, 'riverside', 'inactive')];
    seed(nurseGroup(NORTHSIDE, RIVERSIDE), [
      schedule('nurse-northside', hours(8, 10), NORTHSIDE),
      schedule('nurse-riverside', hours(13, 15), RIVERSIDE),
    ]);
    const { times } = await book({});
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((t) => t.endsWith(`Schedule/nurse-northside @ ${NORTHSIDE}`))).toBe(true);
  });

  it('a provider schedule books as before', async () => {
    const role: PractitionerRole = {
      resourceType: 'PractitionerRole',
      id: 'pr-1',
      location: [{ reference: `Location/${NORTHSIDE}` }],
    };
    seed(role, [schedule('pr-schedule', hours(8, 10))]);
    const { times, response } = await book({ scheduleType: 'provider' });
    expect(response.pickableLocations).toBeUndefined();
    expect(offices(times)).toEqual([NORTHSIDE]);
  });
});
