import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, FhirResource, Location, PractitionerRole, Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { SCHEDULE_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { makeProviderScheduleDay } from 'utils/lib/utils/scheduleRanges';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const { updateAppointmentTime } = vi.hoisted(() => ({ updateAppointmentTime: vi.fn() }));

const TZ = 'America/Chicago';
const DAY = DateTime.now().setZone(TZ).plus({ days: 1 }).startOf('day');
const hours = makeProviderScheduleDay([
  { start: 8 * 60 + 30, end: 12 * 60 },
  { start: 13 * 60 + 50, end: 16 * 60 + 30 },
]);
const schedule: Schedule = {
  resourceType: 'Schedule',
  id: 'sched-1',
  actor: [{ reference: 'PractitionerRole/pr-1' }],
  extension: [
    {
      url: SCHEDULE_EXTENSION_URL,
      valueString: JSON.stringify({
        schedule: Object.fromEntries(
          ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, hours])
        ),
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
  practitioner: { reference: 'Practitioner/p-1' },
};
const location: Location = { resourceType: 'Location', id: 'loc-1', name: 'Blue Springs' };
const visitStart = DAY.plus({ hours: 9 });
const SLOT_ID = '00000000-0000-4000-8000-0000000000b1';
// A 30-minute well visit.
const appointment: Appointment = {
  resourceType: 'Appointment',
  id: '00000000-0000-4000-8000-0000000000a1',
  status: 'booked',
  start: visitStart.toUTC().toISO()!,
  end: visitStart.plus({ minutes: 30 }).toUTC().toISO()!,
  slot: [{ reference: `Slot/${SLOT_ID}` }],
  participant: [
    { actor: { reference: 'Patient/pat-1' }, status: 'accepted' },
    { actor: { reference: 'Location/loc-1' }, status: 'accepted' },
    { actor: { reference: 'PractitionerRole/pr-1' }, status: 'accepted' },
  ],
};
const slot: Slot = {
  resourceType: 'Slot',
  id: SLOT_ID,
  status: 'busy',
  start: appointment.start!,
  end: appointment.end!,
  schedule: { reference: 'Schedule/sched-1' },
};

const search = vi.fn(async ({ resourceType }: { resourceType: string }) => {
  let result: FhirResource[] = [];
  if (resourceType === 'Appointment') result = [appointment, location, slot, schedule];
  else if (resourceType === 'Schedule') result = [schedule, role];
  else if (resourceType === 'PractitionerRole') result = [role, schedule];
  return { entry: result.map((resource) => ({ resource })), unbundle: () => result };
});

vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token: vi.fn().mockResolvedValue('token') }));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: vi.fn(() => ({
    fhir: {
      search,
      get: vi.fn().mockResolvedValue({ resourceType: 'Patient', id: 'pat-1' }),
      create: vi.fn().mockResolvedValue({}),
    },
  })),
}));
vi.mock('../../src/shared/fhir', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updateAppointmentTime,
}));
vi.mock('../../src/shared/userAuditLog', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuditEvent: vi.fn(),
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

import { index as updateRaw } from '../../src/patient/appointment/prebook-update-appointment/index';
import { index as detailsRaw } from '../../src/patient/get-appointment-details/index';

type Handler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const details = detailsRaw as unknown as Handler;
const update = updateRaw as unknown as Handler;
const secrets = { ENVIRONMENT: 'local', IN_PERSON_PREBOOK_DISPLAY_TOMORROW_SLOTS_AT_HOUR: '17' };
const minutes = (s: { start: string; end?: string }): number =>
  DateTime.fromISO(s.end!).diff(DateTime.fromISO(s.start), 'minutes').minutes;

beforeEach(() => {
  vi.clearAllMocks();
  updateAppointmentTime.mockResolvedValue({ ...appointment, participant: appointment.participant });
});

describe('reschedule keeps the visit length', () => {
  it('the reschedule list offers times as long as the visit', async () => {
    const result = await details({
      body: JSON.stringify({ appointmentID: appointment.id }),
      secrets,
    } as unknown as ZambdaInput);
    const body = JSON.parse(result.body) as { availableSlots: { slot: Slot }[] };
    expect(body.availableSlots.length).toBeGreaterThan(0);
    expect(new Set(body.availableSlots.map((s) => minutes(s.slot as { start: string; end: string })))).toEqual(
      new Set([30])
    );
  });

  it('moving the visit keeps its 30 minutes even when the slot sent is 15', async () => {
    const newStart = DAY.plus({ hours: 10 });
    const result = await update({
      body: JSON.stringify({
        appointmentID: appointment.id,
        slot: {
          resourceType: 'Slot',
          status: 'free',
          start: newStart.toISO(),
          end: newStart.plus({ minutes: 15 }).toISO(),
          schedule: { reference: 'Schedule/sched-1' },
        },
      }),
      secrets,
    } as unknown as ZambdaInput);
    expect(JSON.parse(result.body).message).toBe('Successfully updated an appointment');
    const [, start, end, , sentSlot] = updateAppointmentTime.mock.calls[0];
    expect(DateTime.fromISO(end).diff(DateTime.fromISO(start), 'minutes').minutes).toBe(30);
    expect(minutes(sentSlot)).toBe(30);
  });
});

describe('reschedule checks the new time unless it is the visit’s own Slot', () => {
  const move = async (start: DateTime, id?: string): Promise<string> => {
    const result = await update({
      body: JSON.stringify({
        appointmentID: appointment.id,
        slot: {
          resourceType: 'Slot',
          status: 'free',
          ...(id && { id }),
          start: start.toISO(),
          end: start.plus({ minutes: 30 }).toISO(),
          schedule: { reference: 'Schedule/sched-1' },
        },
      }),
      secrets,
    } as unknown as ZambdaInput);
    return JSON.parse(result.body).message;
  };

  it.each([
    ['12:30 (blocked time)', 12, 30],
    ['19:00 (after hours)', 19, 0],
  ])('refuses %s with a Slot id that is not the visit’s own', async (_label, hour, minute) => {
    const start = DAY.plus({ hours: hour, minutes: minute });
    expect(await move(start)).toBe('Slot unavailable');
    expect(await move(start, '3f1c2a9e-1111-4222-8333-444455556666')).toBe('Slot unavailable');
    expect(updateAppointmentTime).not.toHaveBeenCalled();
  });

  it('refuses the visit’s own Slot id sent with a different time', async () => {
    expect(await move(DAY.plus({ hours: 12, minutes: 30 }), slot.id)).toBe('Slot unavailable');
    expect(updateAppointmentTime).not.toHaveBeenCalled();
  });

  it('accepts the visit’s own Slot at its own time', async () => {
    expect(await move(visitStart, slot.id)).toBe('Successfully updated an appointment');
  });
});
