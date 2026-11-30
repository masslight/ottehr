import { User } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Appointment,
  Encounter,
  FhirResource,
  HealthcareService,
  Location,
  Patient,
  Practitioner,
  PractitionerRole,
  Schedule,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  SCHEDULE_AT_LOCATION_EXTENSION_URL,
  SCHEDULE_EXTENSION_URL,
  SCHEDULE_STRATEGY_SYSTEM,
  SERVICE_CATEGORY_SYSTEM,
  TIMEZONE_EXTENSION_URL,
} from 'utils/lib/fhir/constants';
import {
  GetProviderScheduleViewResponse,
  SaveProviderHoursResponse,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { ClosureType } from 'utils/lib/types/common';
import { APIErrorCode } from 'utils/lib/types/errors';
import {
  makeProviderOverrideDay,
  makeProviderScheduleDay,
  MinuteRange,
  toScheduleTimeRanges,
} from 'utils/lib/utils/scheduleRanges';
import { DailySchedule, ScheduleDay, ScheduleExtension } from 'utils/lib/utils/scheduleUtils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const { mockUserMe, store, transaction } = vi.hoisted(() => ({
  mockUserMe: vi.fn(),
  store: { resources: [] as unknown[] },
  transaction: vi.fn(),
}));

vi.mock('utils/lib/auth/user-me.helper', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  userMe: mockUserMe,
}));
vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m-token'),
}));
vi.mock('../../src/shared/pdf/service-category-catalog', () => ({
  fetchServiceCategoryCatalog: vi
    .fn()
    .mockResolvedValue([{ id: 'hs-sick', code: 'sick-visit', name: 'Sick visit', abbreviation: 'SV' }]),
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

type Params = { name: string; value: string }[];
const param = (params: Params, name: string): string[] => params.filter((p) => p.name === name).map((p) => p.value);
const all = <T extends FhirResource>(type: string): T[] =>
  (store.resources as FhirResource[]).filter((r) => r.resourceType === type) as T[];

/** In-memory FHIR answering only the searches these two zambdas make. */
const fakeSearch = vi.fn(async ({ resourceType, params }: { resourceType: string; params: Params }) => {
  let result: FhirResource[] = [];
  if (resourceType === 'Schedule') {
    const schedule = all<Schedule>('Schedule').find((s) => s.id === param(params, '_id')[0]);
    const role = all<PractitionerRole>('PractitionerRole').find(
      (r) => schedule?.actor?.[0]?.reference === `PractitionerRole/${r.id}`
    );
    result = [schedule, role].filter((r): r is Schedule | PractitionerRole => !!r);
  } else if (resourceType === 'PractitionerRole') {
    const practitioners = param(params, 'practitioner')[0]?.split(',');
    const locations = param(params, 'location')[0]?.split(',');
    const roles = all<PractitionerRole>('PractitionerRole').filter(
      (r) =>
        (!practitioners || practitioners.includes(r.practitioner?.reference ?? '')) &&
        (!locations || locations.includes(r.location?.[0]?.reference ?? ''))
    );
    const refs = new Set(roles.map((r) => `PractitionerRole/${r.id}`));
    const included = param(params, '_include');
    result = [
      ...roles,
      ...all<Schedule>('Schedule').filter((s) => refs.has(s.actor?.[0]?.reference ?? '')),
      ...(included.length
        ? [
            ...all<Practitioner>('Practitioner'),
            ...all<Location>('Location'),
            ...all<HealthcareService>('HealthcareService'),
          ]
        : []),
    ];
  } else if (resourceType === 'HealthcareService') {
    // Groups (by strategy characteristic) with their own Schedules and their Locations.
    const groups = all<HealthcareService>('HealthcareService').filter(
      (h) => h.characteristic?.some((cc) => cc.coding?.some((c) => c.system === SCHEDULE_STRATEGY_SYSTEM))
    );
    const refs = new Set(groups.map((g) => `HealthcareService/${g.id}`));
    result = [
      ...groups,
      ...all<Schedule>('Schedule').filter((s) => refs.has(s.actor?.[0]?.reference ?? '')),
      ...all<Location>('Location'),
    ];
  } else if (resourceType === 'Appointment') {
    const actors = param(params, 'actor')[0].split(',');
    const appts = all<Appointment>('Appointment').filter((a) =>
      a.participant.some((p) => actors.includes(p.actor?.reference ?? ''))
    );
    result = [...appts, ...all<Patient>('Patient'), ...all<Encounter>('Encounter')];
  }
  const entries = result.map((resource) => ({ resource, search: { mode: 'match' } }));
  return { entry: entries, total: result.length, unbundle: () => result };
});

vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: vi.fn(() => ({ fhir: { search: fakeSearch, transaction } })),
}));

import { index as viewRaw } from '../../src/ehr/provider-schedule/get-provider-schedule-view/index';
import { index as saveRaw } from '../../src/ehr/provider-schedule/save-provider-hours/index';
import { capacityForDate } from '../../src/ehr/provider-schedule/shared';

type Handler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const save = saveRaw as unknown as Handler;
const view = viewRaw as unknown as Handler;

const TZ = 'America/New_York';
const H = (h: number, m = 0): number => h * 60 + m;
const IDS = {
  sickSchedule: '00000000-0000-4000-8000-000000000001',
  wellSchedule: '00000000-0000-4000-8000-000000000002',
  otherLocSchedule: '00000000-0000-4000-8000-000000000003',
  location: '00000000-0000-4000-8000-0000000000a1',
  otherLocation: '00000000-0000-4000-8000-0000000000a2',
  practitioner: '00000000-0000-4000-8000-0000000000b1',
};
const MORNING: MinuteRange[] = [{ start: H(8), end: H(12) }];
const FULL_DAY: MinuteRange[] = [
  { start: H(8), end: H(12) },
  { start: H(13), end: H(17) },
];
const weekOf = (weekdays: ScheduleDay, weekend: ScheduleDay = makeProviderScheduleDay([])): DailySchedule => ({
  monday: weekdays,
  tuesday: weekdays,
  wednesday: weekdays,
  thursday: weekdays,
  friday: weekdays,
  saturday: weekend,
  sunday: weekend,
});
const schedule = (
  id: string,
  roleId: string,
  ext: Partial<ScheduleExtension> & { schedule: DailySchedule }
): Schedule => ({
  resourceType: 'Schedule',
  id,
  meta: { versionId: '7' },
  actor: [{ reference: `PractitionerRole/${roleId}` }],
  extension: [
    { url: SCHEDULE_EXTENSION_URL, valueString: JSON.stringify({ scheduleOverrides: {}, closures: [], ...ext }) },
    { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
  ],
});
const role = (id: string, locationId: string): PractitionerRole => ({
  resourceType: 'PractitionerRole',
  id,
  active: true,
  practitioner: { reference: `Practitioner/${IDS.practitioner}` },
  location: [{ reference: `Location/${locationId}` }],
  healthcareService: [{ reference: 'HealthcareService/hs-sick' }],
});

// Next week's Monday..Sunday, always in the future.
const MONDAY = DateTime.now().setZone(TZ).startOf('week').plus({ weeks: 1 });
const day = (offset: number): string => MONDAY.plus({ days: offset }).toISODate()!;
const key = (iso: string): string => DateTime.fromISO(iso).toFormat('M/d/yyyy');

const seed = (extra: { sick?: Partial<ScheduleExtension> } = {}): void => {
  store.resources = [
    role('pr-sick', IDS.location),
    role('pr-well', IDS.location),
    role('pr-other', IDS.otherLocation),
    schedule(IDS.sickSchedule, 'pr-sick', { schedule: weekOf(makeProviderScheduleDay(MORNING)), ...extra.sick }),
    schedule(IDS.wellSchedule, 'pr-well', { schedule: weekOf(makeProviderScheduleDay(FULL_DAY)) }),
    schedule(IDS.otherLocSchedule, 'pr-other', { schedule: weekOf(makeProviderScheduleDay(MORNING)) }),
    { resourceType: 'Practitioner', id: IDS.practitioner, name: [{ given: ['Priya'], family: 'Nair' }] },
    { resourceType: 'Location', id: IDS.location, name: 'Northside' },
    { resourceType: 'Location', id: IDS.otherLocation, name: 'Riverside' },
    {
      resourceType: 'HealthcareService',
      id: 'hs-sick',
      name: 'Sick visit',
      type: [{ coding: [{ system: SERVICE_CATEGORY_SYSTEM, code: 'sick-visit' }] }],
    },
  ];
};

const makeInput = (body: Record<string, unknown>): ZambdaInput => ({
  headers: { Authorization: 'Bearer caller-token' },
  body: JSON.stringify(body),
  secrets: { ENVIRONMENT: 'local' },
});
const asUser = (roleName: string): void => {
  mockUserMe.mockResolvedValue({
    id: 'u1',
    name: 'someone@practice.com',
    roles: [{ name: roleName }],
  } as unknown as User);
};

/** The extension each PUT in the last transaction wrote, by Schedule id. */
const written = (): Record<string, ScheduleExtension> => {
  const requests = transaction.mock.calls.at(-1)?.[0].requests ?? [];
  return Object.fromEntries(
    requests.map((r: { resource: Schedule; ifMatch?: string }) => [
      r.resource.id,
      JSON.parse(r.resource.extension!.find((e) => e.url === SCHEDULE_EXTENSION_URL)!.valueString!),
    ])
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

describe('save-provider-hours: role check', () => {
  it.each(['Staff', 'Provider', 'Clinician', 'BillingAdmin'])('rejects %s before any FHIR call', async (roleName) => {
    asUser(roleName);
    const result = await save(makeInput({ action: 'reset-date', scheduleId: IDS.sickSchedule, date: day(1) }));
    expect(result.statusCode).toBe(401);
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.NOT_AUTHORIZED);
    expect(fakeSearch).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(['Administrator', 'Manager', 'Customer Support'])('lets %s save', async (roleName) => {
    asUser(roleName);
    const result = await save(
      makeInput({ action: 'set-date', scheduleId: IDS.sickSchedule, date: day(1), ranges: [] })
    );
    expect(result.statusCode).toBe(200);
  });
});

describe('save-provider-hours: validation', () => {
  beforeEach(() => asUser('Administrator'));
  it.each([
    ['off a 10-minute step', [{ start: '08:05', end: '12:00' }]],
    ['end before start', [{ start: '12:00', end: '08:00' }]],
    [
      'overlapping',
      [
        { start: '08:00', end: '12:00' },
        { start: '11:00', end: '13:00' },
      ],
    ],
  ])('rejects ranges %s', async (_label, ranges) => {
    const result = await save(makeInput({ action: 'set-date', scheduleId: IDS.sickSchedule, date: day(1), ranges }));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('says in plain words which day has times off a 10-minute step', async () => {
    const ranges = [{ start: '08:15', end: '12:00' }];
    const week = await save(
      makeInput({ action: 'set-normal-week', scheduleId: IDS.sickSchedule, week: { monday: ranges } })
    );
    expect(JSON.parse(week.body).message).toBe(
      'Monday: start and end times must be on 10-minute steps (like 8:10 or 8:20).'
    );
    const date = await save(makeInput({ action: 'set-date', scheduleId: IDS.sickSchedule, date: day(3), ranges }));
    expect(JSON.parse(date.body).message).toBe(
      `${MONDAY.plus({ days: 3 }).toFormat(
        'cccc, LLL d'
      )}: start and end times must be on 10-minute steps (like 8:10 or 8:20).`
    );
  });

  it('rejects unknown fields, copy forward beyond 12 weeks and days from two weeks', async () => {
    for (const body of [
      { action: 'reset-date', scheduleId: IDS.sickSchedule, date: day(1), resourceType: 'Patient' },
      { action: 'save-week', scheduleId: IDS.sickSchedule, days: [{ date: day(0), ranges: [] }], copyForwardWeeks: 13 },
      {
        action: 'save-week',
        scheduleId: IDS.sickSchedule,
        days: [
          { date: day(0), ranges: [] },
          { date: day(7), ranges: [] },
        ],
      },
    ]) {
      const result = await save(makeInput(body));
      expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    }
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('save-provider-hours: writes', () => {
  beforeEach(() => asUser('Administrator'));

  it('set-date writes an override to the named schedule only, even when a peer has the same hours', async () => {
    // Give the Well schedule the same morning as Sick + follow-up on Tuesday, so the two match that day.
    seed();
    const well = (store.resources as Schedule[]).find((r) => r.id === IDS.wellSchedule)!;
    well.extension![0].valueString = JSON.stringify({
      schedule: weekOf(makeProviderScheduleDay(MORNING)),
      scheduleOverrides: {},
      closures: [],
    });
    const result = await save(
      makeInput({
        action: 'set-date',
        scheduleId: IDS.sickSchedule,
        date: day(1),
        ranges: [{ start: '08:30', end: '11:50' }],
      })
    );
    const body = JSON.parse(result.body) as SaveProviderHoursResponse;
    expect(body.updatedScheduleIds).toEqual([IDS.sickSchedule]);
    const ext = written();
    expect(ext[IDS.wellSchedule]).toBeUndefined();
    expect(ext[IDS.sickSchedule].scheduleOverrides[key(day(1))].ranges).toEqual([{ start: '08:30', end: '11:50' }]);
    expect(ext[IDS.sickSchedule].scheduleOverrides[key(day(1))]).toMatchObject({
      open: 8,
      openingBuffer: 30,
      close: 12,
      closingBuffer: 10,
    });
    expect(ext[IDS.otherLocSchedule]).toBeUndefined();
    const put = transaction.mock.calls[0][0].requests.find((r: { url: string }) => r.url.endsWith(IDS.sickSchedule));
    expect(put.ifMatch).toBe('W/"7"');
  });

  it('set-date leaves a peer with different hours alone', async () => {
    const result = await save(
      makeInput({
        action: 'set-date',
        scheduleId: IDS.sickSchedule,
        date: day(1),
        ranges: [{ start: '09:00', end: '12:00' }],
      })
    );
    expect(JSON.parse(result.body).updatedScheduleIds).toEqual([IDS.sickSchedule]);
  });

  it('Not working saves a one-day closure; matching the normal week removes the change', async () => {
    await save(makeInput({ action: 'set-date', scheduleId: IDS.sickSchedule, date: day(2), ranges: [] }));
    expect(written()[IDS.sickSchedule].closures).toEqual([
      { type: ClosureType.OneDay, start: key(day(2)), end: '', notWorking: true },
    ]);

    seed({ sick: { scheduleOverrides: { [key(day(2))]: makeProviderOverrideDay([{ start: H(9), end: H(10) }]) } } });
    await save(
      makeInput({
        action: 'set-date',
        scheduleId: IDS.sickSchedule,
        date: day(2),
        ranges: [{ start: '08:00', end: '12:00' }],
      })
    );
    expect(written()[IDS.sickSchedule].scheduleOverrides).toEqual({});
  });

  it('reset-date removes the override and the Not working closure but keeps an Admin Closed Date', async () => {
    seed({
      sick: {
        scheduleOverrides: { [key(day(1))]: makeProviderOverrideDay([{ start: H(9), end: H(10) }]) },
        closures: [
          { type: ClosureType.OneDay, start: key(day(2)), end: '', notWorking: true },
          { type: ClosureType.OneDay, start: key(day(3)), end: '' },
        ],
      },
    });
    await save(makeInput({ action: 'reset-date', scheduleId: IDS.sickSchedule, date: day(1) }));
    expect(written()[IDS.sickSchedule].scheduleOverrides).toEqual({});
    await save(makeInput({ action: 'reset-date', scheduleId: IDS.sickSchedule, date: day(2) }));
    expect(written()[IDS.sickSchedule].closures).toEqual([{ type: ClosureType.OneDay, start: key(day(3)), end: '' }]);
    const result = await save(makeInput({ action: 'reset-date', scheduleId: IDS.sickSchedule, date: day(3) }));
    expect(JSON.parse(result.body).skipped).toEqual([{ date: day(3), reason: 'closed-date' }]);
  });

  it('refuses to change a past date (skipped as past)', async () => {
    const past = DateTime.now().setZone(TZ).minus({ days: 3 }).toISODate()!;
    const result = await save(makeInput({ action: 'set-date', scheduleId: IDS.sickSchedule, date: past, ranges: [] }));
    expect(JSON.parse(result.body)).toMatchObject({ savedDates: [], skipped: [{ date: past, reason: 'past' }] });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('save-week + copy forward keeps dates already changed and skips Closed Dates', async () => {
    seed({
      sick: {
        scheduleOverrides: { [key(day(8))]: makeProviderOverrideDay([{ start: H(10), end: H(11) }]) },
        closures: [{ type: ClosureType.Period, start: key(day(14)), end: key(day(15)) }],
      },
    });
    const result = await save(
      makeInput({
        action: 'save-week',
        scheduleId: IDS.sickSchedule,
        days: [
          { date: day(0), ranges: [{ start: '08:30', end: '12:00' }] },
          { date: day(1), ranges: [{ start: '08:30', end: '12:00' }] },
        ],
        copyForwardWeeks: 2,
      })
    );
    const body = JSON.parse(result.body) as SaveProviderHoursResponse;
    expect(body.skipped).toEqual(
      expect.arrayContaining([
        { date: day(8), reason: 'already-changed' },
        { date: day(14), reason: 'closed-date' },
        { date: day(15), reason: 'closed-date' },
      ])
    );
    const overrides = written()[IDS.sickSchedule].scheduleOverrides;
    expect(overrides[key(day(0))].ranges).toEqual([{ start: '08:30', end: '12:00' }]);
    expect(overrides[key(day(7))].ranges).toEqual([{ start: '08:30', end: '12:00' }]);
    expect(overrides[key(day(8))].ranges).toEqual([{ start: '10:00', end: '11:00' }]); // kept
    expect(overrides[key(day(14))]).toBeUndefined();
    // Wednesday was the normal week, so copying it adds no override.
    expect(overrides[key(day(9))]).toBeUndefined();
  });

  it('copy forward does not copy a day set to Not working (a holiday or vacation)', async () => {
    const result = await save(
      makeInput({
        action: 'save-week',
        scheduleId: IDS.sickSchedule,
        days: [
          { date: day(0), ranges: [{ start: '08:30', end: '12:00' }] },
          { date: day(3), ranges: [] },
        ],
        copyForwardWeeks: 2,
      })
    );
    const body = JSON.parse(result.body) as SaveProviderHoursResponse;
    expect(body.skipped).toEqual(
      expect.arrayContaining([
        { date: day(10), reason: 'not-working' },
        { date: day(17), reason: 'not-working' },
      ])
    );
    const ext = written()[IDS.sickSchedule];
    expect(ext.closures).toEqual([{ type: ClosureType.OneDay, start: key(day(3)), end: '', notWorking: true }]);
    expect(ext.scheduleOverrides[key(day(7))].ranges).toEqual([{ start: '08:30', end: '12:00' }]);
  });

  it('a later copy replaces days copied before but keeps days changed by hand', async () => {
    const week = (ranges: { start: string; end: string }[]): Record<string, unknown> => ({
      action: 'save-week',
      scheduleId: IDS.sickSchedule,
      days: [
        { date: day(0), ranges },
        { date: day(1), ranges },
      ],
      copyForwardWeeks: 1,
    });
    await save(makeInput(week([{ start: '08:30', end: '12:00' }])));
    const copied = written()[IDS.sickSchedule];
    expect(copied.scheduleOverrides[key(day(7))]).toMatchObject({ copiedFrom: day(0) });
    expect(copied.scheduleOverrides[key(day(0))].copiedFrom).toBeUndefined();

    // Tuesday next week is then changed by hand; the week is corrected and copied again.
    copied.scheduleOverrides[key(day(8))] = makeProviderOverrideDay([{ start: H(10), end: H(11) }]);
    seed({ sick: copied });
    const result = await save(makeInput(week([{ start: '09:00', end: '12:00' }])));
    expect(JSON.parse(result.body).skipped).toEqual([{ date: day(8), reason: 'already-changed' }]);
    const again = written()[IDS.sickSchedule].scheduleOverrides;
    expect(again[key(day(7))]).toMatchObject({ ranges: [{ start: '09:00', end: '12:00' }], copiedFrom: day(0) });
    expect(again[key(day(8))].ranges).toEqual([{ start: '10:00', end: '11:00' }]);
  });

  it('Save week writes only days whose hours changed; an untouched copied day stays copied (R2-C3)', async () => {
    seed({
      sick: {
        scheduleOverrides: {
          [key(day(8))]: { ...makeProviderOverrideDay([{ start: H(8, 30), end: H(12) }]), copiedFrom: day(1) },
        },
      },
    });
    const morning = toScheduleTimeRanges(MORNING);
    const days = [7, 8, 9, 10, 11, 12, 13].map((i) => ({
      date: day(i),
      ranges:
        i === 8
          ? [{ start: '08:30', end: '12:00' }]
          : i === 10
          ? [{ start: '09:00', end: '12:00' }]
          : i > 11
          ? []
          : morning,
    }));
    const result = await save(makeInput({ action: 'save-week', scheduleId: IDS.sickSchedule, days }));
    expect(JSON.parse(result.body).savedDates).toEqual([day(10)]);
    const overrides = written()[IDS.sickSchedule].scheduleOverrides;
    expect(overrides[key(day(8))]).toMatchObject({ copiedFrom: day(1) });
    expect(overrides[key(day(10))].ranges).toEqual([{ start: '09:00', end: '12:00' }]);
  });

  it('copy forward counts only the days it changed (a normal day off copied as off is not set)', async () => {
    const morning = toScheduleTimeRanges(MORNING);
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => ({
      date: day(i),
      ranges: i === 0 ? [{ start: '08:30', end: '12:00' }] : i > 4 ? [] : morning,
    }));
    const result = await save(
      makeInput({ action: 'save-week', scheduleId: IDS.sickSchedule, days, copyForwardWeeks: 2 })
    );
    expect(JSON.parse(result.body).savedDates).toEqual([day(0), day(7), day(14)]);
  });

  it('set-normal-week writes ranges and legacy fields to the named schedule', async () => {
    await save(
      makeInput({
        action: 'set-normal-week',
        scheduleId: IDS.sickSchedule,
        week: {
          monday: [
            { start: '08:30', end: '12:00' },
            { start: '13:50', end: '16:30' },
          ],
          saturday: [],
        },
      })
    );
    const ext = written()[IDS.sickSchedule];
    expect(ext.schedule.monday).toMatchObject({
      workingDay: true,
      open: 8,
      openingBuffer: 30,
      close: 17,
      closingBuffer: 30,
    });
    expect(ext.schedule.monday.ranges).toHaveLength(2);
    expect(ext.schedule.saturday.workingDay).toBe(false);
    expect(ext.schedule.tuesday.ranges).toEqual([{ start: '08:00', end: '12:00' }]);
  });

  it('set-normal-week on one of two new (all Not working) schedules writes only that schedule', async () => {
    const notWorking = { schedule: weekOf(makeProviderScheduleDay([]), makeProviderScheduleDay([])) };
    store.resources = [
      ...(store.resources as FhirResource[]).filter((r) => r.resourceType !== 'Schedule'),
      schedule(IDS.sickSchedule, 'pr-sick', notWorking),
      schedule(IDS.wellSchedule, 'pr-well', notWorking),
    ];
    const result = await save(
      makeInput({
        action: 'set-normal-week',
        scheduleId: IDS.sickSchedule,
        week: { monday: [{ start: '08:00', end: '12:00' }] },
      })
    );
    expect(JSON.parse(result.body).updatedScheduleIds).toEqual([IDS.sickSchedule]);
    expect(written()[IDS.wellSchedule]).toBeUndefined();
  });

  it('a non-provider schedule id is not editable here', async () => {
    store.resources = [
      {
        resourceType: 'Schedule',
        id: IDS.sickSchedule,
        actor: [{ reference: `Location/${IDS.location}` }],
        extension: [{ url: SCHEDULE_EXTENSION_URL, valueString: '{}' }],
      },
    ];
    const result = await save(makeInput({ action: 'reset-date', scheduleId: IDS.sickSchedule, date: day(1) }));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
  });
});

describe('get-provider-schedule-view', () => {
  it('rejects a caller without a staff role', async () => {
    mockUserMe.mockResolvedValue({ id: 'p', name: '+15555550100', roles: [] } as unknown as User);
    const result = await view(makeInput({ startDate: day(0), endDate: day(6) }));
    expect(result.statusCode).toBe(401);
    expect(fakeSearch).not.toHaveBeenCalled();
  });

  it('rejects a range over 42 days and client-supplied query strings', async () => {
    asUser('Staff');
    for (const body of [
      { startDate: day(0), endDate: MONDAY.plus({ days: 42 }).toISODate() },
      { startDate: day(0), endDate: day(6), locationIds: ['Location/x,Patient/y'] },
      { startDate: day(0), endDate: day(6), scheduleOwnerIds: ['abc&_include=*'] },
      { startDate: day(0), endDate: day(6), practitionerId: IDS.practitioner },
    ]) {
      const result = await view(makeInput(body));
      expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    }
    expect(fakeSearch).not.toHaveBeenCalled();
  });

  it('groups schedules by provider and resolves each date (override, Not working, Closed Date) with visits', async () => {
    asUser('Staff');
    seed({
      sick: {
        scheduleOverrides: { [key(day(1))]: makeProviderOverrideDay([{ start: H(9), end: H(10) }]) },
        closures: [
          { type: ClosureType.OneDay, start: key(day(2)), end: '', notWorking: true },
          { type: ClosureType.OneDay, start: key(day(3)), end: '' },
        ],
      },
    });
    const start = MONDAY.plus({ hours: 9, minutes: 40 });
    store.resources.push(
      {
        resourceType: 'Patient',
        id: 'pat-1',
        name: [{ given: ['Noah'], family: 'Diaz' }],
        identifier: [{ system: 'ssn', value: '123-45-6789' }],
      } as Patient,
      {
        resourceType: 'Appointment',
        id: 'appt-1',
        status: 'arrived',
        start: start.toUTC().toISO()!,
        end: start.plus({ minutes: 10 }).toUTC().toISO()!,
        description: 'Ear pain',
        serviceCategory: [{ coding: [{ system: SERVICE_CATEGORY_SYSTEM, code: 'sick-visit' }] }],
        participant: [
          { actor: { reference: 'Patient/pat-1' }, status: 'accepted' },
          { actor: { reference: 'PractitionerRole/pr-sick' }, status: 'accepted' },
        ],
      } as Appointment,
      {
        resourceType: 'Appointment',
        id: 'appt-cancelled',
        status: 'cancelled',
        start: start.toUTC().toISO()!,
        end: start.plus({ minutes: 10 }).toUTC().toISO()!,
        participant: [
          { actor: { reference: 'Patient/pat-1' }, status: 'accepted' },
          { actor: { reference: 'PractitionerRole/pr-sick' }, status: 'accepted' },
        ],
      } as Appointment,
      {
        resourceType: 'Encounter',
        id: 'enc-1',
        status: 'planned',
        class: { code: 'AMB' },
        appointment: [{ reference: 'Appointment/appt-1' }],
      } as Encounter
    );

    const result = await view(makeInput({ startDate: day(0), endDate: day(6), locationIds: [IDS.location] }));
    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body) as GetProviderScheduleViewResponse;
    expect(body.providers).toHaveLength(1);
    const provider = body.providers[0];
    expect(provider.name).toBe('Priya Nair');
    expect(provider.schedules.map((s) => s.scheduleId).sort()).toEqual([IDS.sickSchedule, IDS.wellSchedule].sort());

    const sick = provider.schedules.find((s) => s.scheduleId === IDS.sickSchedule)!;
    expect(sick).toMatchObject({ locationId: IDS.location, locationName: 'Northside', allServices: false });
    expect(sick.services).toEqual([{ id: 'hs-sick', name: 'Sick visit' }]);
    expect(sick.normalWeek.monday).toEqual([{ start: '08:00', end: '12:00' }]);
    expect(sick.normalWeek.saturday).toEqual([]);
    expect(sick.days[0]).toMatchObject({ date: day(0), ranges: [{ start: '08:00', end: '12:00' }], changed: false });
    expect(sick.days[1]).toMatchObject({ ranges: [{ start: '09:00', end: '10:00' }], changed: true });
    expect(sick.days[2]).toMatchObject({ ranges: [], changed: true });
    expect(sick.days[2].closed).toBeUndefined();
    expect(sick.days[3]).toMatchObject({ ranges: [], closed: 'closed-date', changed: false });

    expect(sick.days[0].visits).toEqual([
      {
        appointmentId: 'appt-1',
        patientId: 'pat-1',
        patientName: 'Noah Diaz',
        serviceCategoryCode: 'sick-visit',
        serviceAbbreviation: 'SV',
        reasonForVisit: 'Ear pain',
        start: start.toUTC().toISO(),
        lengthMinutes: 10,
        status: 'arrived',
      },
    ]);
    expect(result.body).not.toContain('123-45-6789');

    const appointmentSearch = fakeSearch.mock.calls.find((c) => c[0].resourceType === 'Appointment')![0];
    expect(param(appointmentSearch.params, 'actor')[0].split(',').sort()).toEqual(
      ['PractitionerRole/pr-sick', 'PractitionerRole/pr-well'].sort()
    );
  });

  it('lists providers by last name, then first name, showing first name first', async () => {
    asUser('Staff');
    const others = [
      ['00000000-0000-4000-8000-0000000000c1', 'Aaron', 'Young'],
      ['00000000-0000-4000-8000-0000000000c2', 'Zoe', 'Adams'],
      ['00000000-0000-4000-8000-0000000000c3', 'Adam', 'Nair'],
    ];
    others.forEach(([id, given, family], i) => {
      const roleId = `pr-extra-${i}`;
      store.resources.push(
        { resourceType: 'Practitioner', id, name: [{ given: [given], family }] },
        { ...role(roleId, IDS.location), practitioner: { reference: `Practitioner/${id}` } },
        schedule(`00000000-0000-4000-8000-00000000000${i + 4}`, roleId, {
          schedule: weekOf(makeProviderScheduleDay(MORNING)),
        })
      );
    });
    const result = await view(makeInput({ startDate: day(0), endDate: day(0), locationIds: [IDS.location] }));
    const names = (JSON.parse(result.body) as GetProviderScheduleViewResponse).providers.map((p) => p.name);
    expect(names).toEqual(['Zoe Adams', 'Adam Nair', 'Priya Nair', 'Aaron Young']);
  });

  it("with one office picked, adds the provider's hours at their other office (name and hours, no visits)", async () => {
    asUser('Staff');
    const start = MONDAY.plus({ hours: 9 });
    store.resources.push(
      { resourceType: 'Patient', id: 'pat-2', name: [{ given: ['Ava'], family: 'Brooks' }] } as Patient,
      {
        resourceType: 'Appointment',
        id: 'appt-other',
        status: 'booked',
        start: start.toUTC().toISO()!,
        end: start.plus({ minutes: 30 }).toUTC().toISO()!,
        participant: [
          { actor: { reference: 'Patient/pat-2' }, status: 'accepted' },
          { actor: { reference: 'PractitionerRole/pr-other' }, status: 'accepted' },
        ],
      } as Appointment
    );
    const result = await view(makeInput({ startDate: day(0), endDate: day(6), locationIds: [IDS.location] }));
    const provider = (JSON.parse(result.body) as GetProviderScheduleViewResponse).providers[0];
    expect(provider.schedules.map((s) => s.locationId)).not.toContain(IDS.otherLocation);
    expect(provider.elsewhere).toEqual(
      [0, 1, 2, 3, 4].map((offset) => ({
        date: day(offset),
        locationName: 'Riverside',
        ranges: [{ start: '08:00', end: '12:00' }],
      }))
    );
    expect(result.body).not.toContain('Ava Brooks');
    const appointmentSearch = fakeSearch.mock.calls.find((c) => c[0].resourceType === 'Appointment')![0];
    expect(param(appointmentSearch.params, 'actor')[0]).not.toContain('pr-other');

    const everywhere = await view(makeInput({ startDate: day(0), endDate: day(6) }));
    expect((JSON.parse(everywhere.body) as GetProviderScheduleViewResponse).providers[0].elsewhere).toBeUndefined();
  });

  describe('groups', () => {
    const LAB = '00000000-0000-4000-8000-0000000000d1';
    const PEDS = '00000000-0000-4000-8000-0000000000d2';
    const LAB_SCHEDULE = '00000000-0000-4000-8000-0000000000d3';
    const strategy = (code: string): HealthcareService['characteristic'] => [
      { coding: [{ system: SCHEDULE_STRATEGY_SYSTEM, code }] },
    ];
    /** A legacy group day: 8–12 with 2 at a time, then 1 at a time until 1. */
    const labDay: ScheduleDay = {
      open: 8,
      close: 13,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [8, 9, 10, 11, 12].map((h) => ({
        hour: h as ScheduleDay['hours'][number]['hour'],
        capacity: 8,
        providers: h < 12 ? 2 : 1,
      })),
    };
    const seedGroups = (): void => {
      store.resources.push(
        {
          resourceType: 'HealthcareService',
          id: LAB,
          name: 'Lab',
          active: true,
          characteristic: strategy('owns'),
          location: [{ reference: `Location/${IDS.location}` }],
          type: [{ coding: [{ system: SERVICE_CATEGORY_SYSTEM, code: 'sick-visit' }] }],
        } as HealthcareService,
        {
          resourceType: 'HealthcareService',
          id: PEDS,
          name: 'Pediatrics group',
          active: true,
          characteristic: strategy('pools-providers'),
          location: [{ reference: `Location/${IDS.location}` }],
        } as HealthcareService,
        {
          resourceType: 'HealthcareService',
          id: '00000000-0000-4000-8000-0000000000d4',
          name: 'Elsewhere pool',
          active: true,
          characteristic: strategy('pools-providers'),
          location: [{ reference: `Location/${IDS.otherLocation}` }],
        } as HealthcareService,
        {
          ...schedule(LAB_SCHEDULE, 'unused', { schedule: weekOf(labDay) }),
          actor: [{ reference: `HealthcareService/${LAB}` }],
        }
      );
    };

    it('returns a group that owns a schedule with its capacity, services and visits, and a pooled group with members', async () => {
      asUser('Staff');
      seedGroups();
      const start = MONDAY.plus({ hours: 9 });
      store.resources.push(
        { resourceType: 'Patient', id: 'pat-3', name: [{ given: ['Eli'], family: 'Stone' }] } as Patient,
        {
          resourceType: 'Appointment',
          id: 'appt-lab',
          status: 'booked',
          start: start.toUTC().toISO()!,
          end: start.plus({ minutes: 10 }).toUTC().toISO()!,
          participant: [
            { actor: { reference: 'Patient/pat-3' }, status: 'accepted' },
            { actor: { reference: `HealthcareService/${LAB}` }, status: 'accepted' },
          ],
        } as Appointment
      );
      const result = await view(makeInput({ startDate: day(0), endDate: day(0), locationIds: [IDS.location] }));
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body) as GetProviderScheduleViewResponse;
      expect(body.providers.map((p) => p.name)).toEqual(['Priya Nair']);
      expect(body.groups.map((g) => [g.name, g.strategy])).toEqual([
        ['Lab', 'owns'],
        ['Pediatrics group', 'pools-providers'],
      ]);
      const [lab, peds] = body.groups;
      expect(lab.schedules).toHaveLength(1);
      expect(lab.schedules[0]).toMatchObject({
        scheduleId: LAB_SCHEDULE,
        locationId: IDS.location,
        locationName: 'Northside',
        allServices: false,
        services: [{ id: 'hs-sick', name: 'Sick visit', abbreviation: 'SV' }],
      });
      expect(lab.schedules[0].practitionerRoleId).toBeUndefined();
      expect(lab.schedules[0].days[0]).toMatchObject({
        ranges: [{ start: '08:00', end: '13:00' }],
        capacity: [
          { start: '08:00', end: '12:00', count: 2 },
          { start: '12:00', end: '13:00', count: 1 },
        ],
      });
      expect(lab.schedules[0].days[0].visits.map((v) => v.patientName)).toEqual(['Eli Stone']);
      expect(peds.memberPractitionerIds).toEqual([IDS.practitioner]);
      const appointmentSearch = fakeSearch.mock.calls.find((c) => c[0].resourceType === 'Appointment')![0];
      expect(param(appointmentSearch.params, 'actor')[0].split(',')).toContain(`HealthcareService/${LAB}`);
      const groupSearch = fakeSearch.mock.calls.find((c) => c[0].resourceType === 'HealthcareService')![0];
      expect(param(groupSearch.params, 'characteristic')[0]).toContain('|owns');
    });

    it("shows each of a group's schedules at the office it was set up at", async () => {
      // The reported bug: with a Northside and a Riverside schedule, picking Northside showed both,
      // because every group schedule was placed at the first picked office the group lists.
      asUser('Staff');
      seedGroups();
      const RIVERSIDE_SCHEDULE = '00000000-0000-4000-8000-0000000000d5';
      const at = (locationId: string): Schedule['extension'] => [
        { url: SCHEDULE_AT_LOCATION_EXTENSION_URL, valueReference: { reference: `Location/${locationId}` } },
      ];
      const lab = all<HealthcareService>('HealthcareService').find((r) => r.id === LAB)!;
      lab.location = [{ reference: `Location/${IDS.location}` }, { reference: `Location/${IDS.otherLocation}` }];
      const labSchedule = all<Schedule>('Schedule').find((r) => r.id === LAB_SCHEDULE)!;
      labSchedule.extension = [...labSchedule.extension!, ...at(IDS.location)!];
      store.resources.push({
        ...schedule(RIVERSIDE_SCHEDULE, 'unused', { schedule: weekOf(labDay) }),
        actor: [{ reference: `HealthcareService/${LAB}` }],
        extension: [
          ...schedule(RIVERSIDE_SCHEDULE, 'unused', { schedule: weekOf(labDay) }).extension!,
          ...at(IDS.otherLocation)!,
        ],
      });
      const labSchedules = async (locationIds: string[]): Promise<string[][]> => {
        const result = await view(makeInput({ startDate: day(0), endDate: day(0), locationIds }));
        const body = JSON.parse(result.body) as GetProviderScheduleViewResponse;
        return body.groups.find((g) => g.groupId === LAB)!.schedules.map((s) => [s.scheduleId, s.locationName]);
      };
      expect(await labSchedules([IDS.location])).toEqual([[LAB_SCHEDULE, 'Northside']]);
      expect(await labSchedules([IDS.otherLocation])).toEqual([[RIVERSIDE_SCHEDULE, 'Riverside']]);
      expect(await labSchedules([IDS.location, IDS.otherLocation])).toEqual([
        [LAB_SCHEDULE, 'Northside'],
        [RIVERSIDE_SCHEDULE, 'Riverside'],
      ]);
    });

    it('scheduleOwnerIds: a pooled group alone keeps its members; a provider alone returns no groups', async () => {
      asUser('Staff');
      seedGroups();
      const pool = await view(
        makeInput({ startDate: day(0), endDate: day(0), locationIds: [IDS.location], scheduleOwnerIds: [PEDS] })
      );
      const poolBody = JSON.parse(pool.body) as GetProviderScheduleViewResponse;
      expect(poolBody.groups.map((g) => g.name)).toEqual(['Pediatrics group']);
      expect(poolBody.providers.map((p) => p.practitionerId)).toEqual([IDS.practitioner]);

      const provider = await view(
        makeInput({
          startDate: day(0),
          endDate: day(0),
          locationIds: [IDS.location],
          scheduleOwnerIds: [IDS.practitioner],
        })
      );
      const providerBody = JSON.parse(provider.body) as GetProviderScheduleViewResponse;
      expect(providerBody.groups).toEqual([]);
      expect(providerBody.providers.map((p) => p.name)).toEqual(['Priya Nair']);

      const lab = await view(
        makeInput({ startDate: day(0), endDate: day(0), locationIds: [IDS.location], scheduleOwnerIds: [LAB] })
      );
      const labBody = JSON.parse(lab.body) as GetProviderScheduleViewResponse;
      expect(labBody.providers).toEqual([]);
      expect(labBody.groups.map((g) => g.name)).toEqual(['Lab']);
    });
  });
});

describe('capacityForDate', () => {
  it('reads the per-hour count inside the day’s ranges, 1 for a day written as ranges, none when closed', () => {
    const hours = [8, 9, 10].map((h) => ({
      hour: h as ScheduleDay['hours'][number]['hour'],
      capacity: 8,
      providers: h === 10 ? 1 : 2,
    }));
    const legacy: ScheduleDay = { open: 8, close: 11, openingBuffer: 0, closingBuffer: 30, workingDay: true, hours };
    const ext: ScheduleExtension = {
      schedule: weekOf(legacy),
      scheduleOverrides: { [key(day(1))]: makeProviderOverrideDay([{ start: H(9), end: H(10) }]) },
      closures: [{ type: ClosureType.OneDay, start: key(day(2)), end: '' }],
    };
    expect(capacityForDate(ext, day(0))).toEqual([
      { start: H(8), end: H(10), count: 2 },
      { start: H(10), end: H(10, 30), count: 1 },
    ]);
    expect(capacityForDate(ext, day(1))).toEqual([{ start: H(9), end: H(10), count: 1 }]);
    expect(capacityForDate(ext, day(2))).toEqual([]);
  });
});
