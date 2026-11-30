import Oystehr, { User } from '@oystehr/sdk';
import { HealthcareService, PractitionerRole, Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { SCHEDULE_EXTENSION_URL, SlotServiceCategory, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { makeProviderScheduleDay } from 'utils/lib/utils/scheduleRanges';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type CreateAppointmentBasicInput,
  createAppointmentComplexValidation,
  validateCreateAppointmentParams,
} from '../../src/patient/appointment/create-appointment/validateRequestParameters';

/** The service's Cadence as Admin sets it (undefined = Default). */
let serviceCadence: number | undefined;
vi.mock('utils/lib/fhir/serviceCategoryResolution', () => ({
  resolveServiceCategory: vi.fn(async (code: string) => ({ code, cadenceMinutes: serviceCadence })),
}));

const TZ = 'America/New_York';
const DAY = DateTime.now().setZone(TZ).plus({ days: 7 }).startOf('day');
const day = makeProviderScheduleDay([{ start: 8 * 60 + 30, end: 12 * 60 }]);
const schedule: Schedule = {
  resourceType: 'Schedule',
  id: 'sched-1',
  actor: [{ reference: 'PractitionerRole/pr-1' }],
  extension: [
    {
      url: SCHEDULE_EXTENSION_URL,
      valueString: JSON.stringify({
        schedule: {
          monday: day,
          tuesday: day,
          wednesday: day,
          thursday: day,
          friday: day,
          saturday: day,
          sunday: day,
        },
        scheduleOverrides: {},
        closures: [],
      }),
    },
    { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
  ],
};
const role: PractitionerRole = {
  resourceType: 'PractitionerRole',
  id: 'pr-1',
  practitioner: { reference: 'Practitioner/dr-1' },
};
const SLOT_ID = '6f1c2a4e-1111-4b2a-9c3d-000000000001';
const slotAt = (hour: number, minute = 0, id = SLOT_ID, length = 15): Slot => ({
  resourceType: 'Slot',
  id,
  status: 'busy',
  start: DAY.plus({ hours: hour, minutes: minute }).toISO()!,
  end: DAY.plus({ hours: hour, minutes: minute + length }).toISO()!,
  schedule: { reference: 'Schedule/sched-1' },
  serviceCategory: [SlotServiceCategory.inPersonServiceMode],
});

/** Answers the reads create-appointment's validation makes: the Slot bundle, busy Slots, peers. */
const makeOystehr = (
  slot: Slot,
  otherBusy: Slot[],
  sched: Schedule = schedule,
  owner: PractitionerRole | HealthcareService = role
): Oystehr & { fhir: { delete: ReturnType<typeof vi.fn> } } =>
  ({
    fhir: {
      search: vi.fn(async ({ resourceType, params }: { resourceType: string; params: { name: string }[] }) => {
        const has = (name: string): boolean => params.some((p) => p.name === name);
        if (resourceType === 'Slot' && has('_id')) return { unbundle: () => [slot, sched, owner] };
        if (resourceType === 'Slot') return { unbundle: () => [slot, ...otherBusy] };
        if (resourceType === 'Schedule') return { unbundle: () => [sched, owner] };
        if (resourceType === 'PractitionerRole') return { unbundle: () => [role, sched] };
        return { unbundle: () => [] };
      }),
      delete: vi.fn(async () => undefined),
      update: vi.fn(async (r: unknown) => r),
    },
  }) as unknown as Oystehr & { fhir: { delete: ReturnType<typeof vi.fn> } };

const staffUser = { id: 'staff-1', name: 'frontdesk@practice.com', roles: [{ name: 'Staff' }] } as unknown as User;
const patientUser = { id: 'pt-1', name: '+15555550100', roles: [] } as unknown as User;

const basicInput = (user: User, overrides: Partial<CreateAppointmentBasicInput> = {}): CreateAppointmentBasicInput =>
  ({
    slotId: SLOT_ID,
    user,
    isEHRUser: user === staffUser,
    patient: { firstName: 'Noah', lastName: 'Diaz', dateOfBirth: '2020-01-01' },
    secrets: null,
    ...overrides,
  }) as unknown as CreateAppointmentBasicInput;

const body = (extra: Record<string, unknown>): string =>
  JSON.stringify({
    slotId: SLOT_ID,
    patient: { firstName: 'Noah', lastName: 'Diaz', dateOfBirth: '2020-01-01', sex: 'male', noEmail: true },
    ...extra,
  });

describe('create-appointment: a refused staff booking does not leave a busy Slot behind', () => {
  it('deletes the staff-created busy Slot when the time is taken', async () => {
    const slot = slotAt(9);
    const oystehr = makeOystehr(slot, [slotAt(9, 0, 'other-booking')]);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
    expect(oystehr.fhir.delete).toHaveBeenCalledWith({ resourceType: 'Slot', id: SLOT_ID });
  });

  it("never deletes a patient's Slot (busy-tentative expires on its own)", async () => {
    const slot = { ...slotAt(9), status: 'busy-tentative' as const };
    const oystehr = makeOystehr(slot, [slotAt(9, 0, 'other-booking')]);
    await expect(createAppointmentComplexValidation(basicInput(patientUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
    expect(oystehr.fhir.delete).not.toHaveBeenCalled();
  });
});

describe('create-appointment: staff override of availability (A8)', () => {
  it('books a taken time for staff when overrideAvailability is set', async () => {
    const oystehr = makeOystehr(slotAt(9), [slotAt(9, 0, 'other-booking')]);
    const result = await createAppointmentComplexValidation(
      basicInput(staffUser, { overrideAvailability: true }),
      oystehr
    );
    expect(result.slot.id).toBe(SLOT_ID);
    expect(oystehr.fhir.delete).not.toHaveBeenCalled();
  });

  it('books an after-hours time for staff when overrideAvailability is set', async () => {
    const oystehr = makeOystehr(slotAt(12, 0), []);
    await expect(
      createAppointmentComplexValidation(basicInput(staffUser, { overrideAvailability: true }), oystehr)
    ).resolves.toBeDefined();
  });

  it('still refuses staff without the flag', async () => {
    const oystehr = makeOystehr(slotAt(12, 0), []);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
  });

  it('accepts the flag from a staff caller', () => {
    const parsed = validateCreateAppointmentParams(
      { body: body({ overrideAvailability: true }), headers: {}, secrets: null } as never,
      { user: staffUser }
    );
    expect(parsed.overrideAvailability).toBe(true);
  });

  it('rejects the flag from a patient caller', () => {
    expect(() =>
      validateCreateAppointmentParams(
        { body: body({ overrideAvailability: true }), headers: {}, secrets: null } as never,
        { user: patientUser }
      )
    ).toThrow(expect.objectContaining({ code: APIErrorCode.NOT_AUTHORIZED }));
  });

  it('rejects the flag from an M2M caller', () => {
    expect(() =>
      validateCreateAppointmentParams(
        { body: body({ overrideAvailability: true }), headers: {}, secrets: null } as never,
        { m2m: { id: 'm2m-1', isValid: async () => true } }
      )
    ).toThrow(expect.objectContaining({ code: APIErrorCode.NOT_AUTHORIZED }));
  });

  it('rejects the flag from a logged-in user without a staff role', () => {
    const noRole = { id: 'u-2', name: 'someone@example.com', roles: [] } as unknown as User;
    expect(() =>
      validateCreateAppointmentParams(
        { body: body({ overrideAvailability: true }), headers: {}, secrets: null } as never,
        { user: noRole }
      )
    ).toThrow(expect.objectContaining({ code: APIErrorCode.NOT_AUTHORIZED }));
  });
});

describe('create-appointment: staff may start a visit on any open 10-minute row (R2-C2)', () => {
  afterEach(() => {
    serviceCadence = undefined;
  });

  it('accepts a staff booking at 8:40 for a 15-min service with Cadence 15, without override', async () => {
    serviceCadence = 15;
    const oystehr = makeOystehr(slotAt(8, 40), []);
    const result = await createAppointmentComplexValidation(basicInput(staffUser), oystehr);
    expect(result.slot.id).toBe(SLOT_ID);
    expect(oystehr.fhir.delete).not.toHaveBeenCalled();
  });

  it("still accepts staff at a start on the service's grid (8:45)", async () => {
    serviceCadence = 15;
    const oystehr = makeOystehr(slotAt(8, 45), []);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).resolves.toBeDefined();
  });

  it('refuses a patient at 8:40 (patients keep the offered-slot grid)', async () => {
    serviceCadence = 15;
    const slot = { ...slotAt(8, 40), status: 'busy-tentative' as const };
    const oystehr = makeOystehr(slot, []);
    await expect(createAppointmentComplexValidation(basicInput(patientUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
  });

  it('refuses staff at 8:40 when it overlaps another visit', async () => {
    serviceCadence = 15;
    const oystehr = makeOystehr(slotAt(8, 40), [slotAt(8, 30, 'other-booking')]);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
  });

  it('refuses staff off a 10-minute row (8:43)', async () => {
    serviceCadence = 15;
    const oystehr = makeOystehr(slotAt(8, 43), []);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
  });
});

describe('create-appointment: the 10-minute rows also apply to provider days still in whole hours (R3-C3)', () => {
  const wholeHours = {
    open: 8,
    close: 17,
    openingBuffer: 0,
    closingBuffer: 0,
    workingDay: true,
    hours: Array.from({ length: 9 }, (_, i) => ({ hour: 8 + i, capacity: 4, providers: 1 })),
  };
  const legacy: Schedule = {
    ...schedule,
    extension: [
      {
        url: SCHEDULE_EXTENSION_URL,
        valueString: JSON.stringify({
          schedule: Object.fromEntries(
            ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, wholeHours])
          ),
          scheduleOverrides: {},
          closures: [],
        }),
      },
      { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
    ],
  };

  it.each([20, 30])('accepts a staff booking at 8:10 for a %i-min service, without override', async (length) => {
    const oystehr = makeOystehr(slotAt(8, 10, SLOT_ID, length), [], legacy);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).resolves.toBeDefined();
    expect(oystehr.fhir.delete).not.toHaveBeenCalled();
  });

  it('refuses a patient at 8:10 (patients keep the offered-slot grid)', async () => {
    const slot = { ...slotAt(8, 10, SLOT_ID, 20), status: 'busy-tentative' as const };
    await expect(
      createAppointmentComplexValidation(basicInput(patientUser), makeOystehr(slot, [], legacy))
    ).rejects.toMatchObject({ code: APIErrorCode.SLOT_UNAVAILABLE });
  });

  it('refuses staff at 8:10 when it overlaps another visit', async () => {
    const oystehr = makeOystehr(slotAt(8, 10, SLOT_ID, 20), [slotAt(8, 20, 'other-booking', 20)], legacy);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
  });
});

describe("create-appointment: the 10-minute rows also apply to a group's own schedule", () => {
  // Own schedule 9–12 and 1–4, two visits at a time (the Schedule page's "Own schedule · 2 at a time").
  const groupDay = makeProviderScheduleDay([
    { start: 9 * 60, end: 12 * 60 },
    { start: 13 * 60, end: 16 * 60 },
  ]);
  groupDay.hours = groupDay.hours.map((h) => ({ ...h, providers: 2 }));
  const group: HealthcareService = { resourceType: 'HealthcareService', id: 'hs-1', name: 'Lab' };
  const groupSchedule: Schedule = {
    ...schedule,
    actor: [{ reference: 'HealthcareService/hs-1' }],
    extension: [
      {
        url: SCHEDULE_EXTENSION_URL,
        valueString: JSON.stringify({
          schedule: Object.fromEntries(
            ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, groupDay])
          ),
          scheduleOverrides: {},
          closures: [],
        }),
      },
      { url: TIMEZONE_EXTENSION_URL, valueString: TZ },
    ],
  };

  it('accepts a staff booking of 60 minutes at 9:40, without override', async () => {
    const oystehr = makeOystehr(slotAt(9, 40, SLOT_ID, 60), [], groupSchedule, group);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).resolves.toBeDefined();
    expect(oystehr.fhir.delete).not.toHaveBeenCalled();
  });

  it('refuses a patient at 9:40 (patients keep the offered-slot grid)', async () => {
    const slot = { ...slotAt(9, 40, SLOT_ID, 60), status: 'busy-tentative' as const };
    await expect(
      createAppointmentComplexValidation(basicInput(patientUser), makeOystehr(slot, [], groupSchedule, group))
    ).rejects.toMatchObject({ code: APIErrorCode.SLOT_UNAVAILABLE });
  });

  it('refuses staff at 9:40 once both places are taken', async () => {
    const busy = [slotAt(9, 30, 'b1', 60), slotAt(10, 0, 'b2', 30)];
    const oystehr = makeOystehr(slotAt(9, 40, SLOT_ID, 60), busy, groupSchedule, group);
    await expect(createAppointmentComplexValidation(basicInput(staffUser), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.SLOT_UNAVAILABLE,
    });
  });
});
