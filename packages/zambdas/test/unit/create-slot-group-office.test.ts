import { APIGatewayProxyResult } from 'aws-lambda';
import { FhirResource, HealthcareService, Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { SCHEDULE_AT_LOCATION_EXTENSION_URL, SCHEDULE_STRATEGY_SYSTEM } from 'utils/lib/fhir/constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { getSlotAtLocationId } from 'utils/lib/utils/scheduleUtils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

// create-slot (patient-facing) for a group's own schedule: which office a client may stamp on the Slot.

const { store } = vi.hoisted(() => ({ store: { resources: [] as FhirResource[] } }));
const fhir = {
  get: vi.fn(async ({ resourceType, id }: { resourceType: string; id: string }) => {
    const found = store.resources.find((r) => r.resourceType === resourceType && r.id === id);
    if (!found) throw new Error('not found');
    return found;
  }),
  create: vi.fn(async (slot: Slot) => ({ ...slot, id: 'new-slot' })),
};

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m-token'),
}));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: vi.fn(() => ({ fhir })),
}));
vi.mock('../../src/ehr/paperwork-flow/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveFlowCanonicalForServiceMode: vi.fn().mockResolvedValue(undefined),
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

import { index as createSlotRaw } from '../../src/patient/bookable/create-slot/index';

const createSlot = createSlotRaw as unknown as (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const GROUP = '00000000-0000-4000-8000-0000000000c1';
const NORTHSIDE = '00000000-0000-4000-8000-0000000000a1';
const RIVERSIDE = '00000000-0000-4000-8000-0000000000a2';
const RIVERSIDE_SCHEDULE = '00000000-0000-4000-8000-0000000000d1';
const LEGACY_SCHEDULE = '00000000-0000-4000-8000-0000000000d2';

const groupSchedule = (id: string, atLocationId?: string): Schedule => ({
  resourceType: 'Schedule',
  id,
  actor: [{ reference: `HealthcareService/${GROUP}` }],
  extension: atLocationId
    ? [{ url: SCHEDULE_AT_LOCATION_EXTENSION_URL, valueReference: { reference: `Location/${atLocationId}` } }]
    : [],
});

const call = (scheduleId: string, atLocationId: string): Promise<APIGatewayProxyResult> =>
  createSlot({
    headers: {},
    body: JSON.stringify({
      scheduleId,
      startISO: DateTime.now().plus({ days: 7 }).startOf('hour').toISO(),
      lengthInMinutes: 15,
      serviceModality: 'in-person',
      status: 'busy-tentative',
      atLocationId,
    }),
    secrets: { ENVIRONMENT: 'local' },
  } as unknown as ZambdaInput);

beforeEach(() => {
  vi.clearAllMocks();
  store.resources = [
    {
      resourceType: 'HealthcareService',
      id: GROUP,
      characteristic: [{ coding: [{ system: SCHEDULE_STRATEGY_SYSTEM, code: 'owns' }] }],
      location: [{ reference: `Location/${NORTHSIDE}` }, { reference: `Location/${RIVERSIDE}` }],
    } as HealthcareService,
    { resourceType: 'Location', id: NORTHSIDE, status: 'active' },
    { resourceType: 'Location', id: RIVERSIDE, status: 'active' },
    groupSchedule(RIVERSIDE_SCHEDULE, RIVERSIDE),
    groupSchedule(LEGACY_SCHEDULE),
  ];
});

describe("create-slot: the office on a group's own schedule", () => {
  it("stamps the office the group's schedule is at", async () => {
    const result = await call(RIVERSIDE_SCHEDULE, RIVERSIDE);
    expect(result.statusCode).toBe(200);
    expect(getSlotAtLocationId(JSON.parse(result.body) as Slot)).toBe(RIVERSIDE);
  });

  it("refuses another of the group's offices for a schedule set up at one office", async () => {
    // A crafted call must not book the Riverside schedule's time as a Northside visit.
    const result = await call(RIVERSIDE_SCHEDULE, NORTHSIDE);
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    expect(fhir.create).not.toHaveBeenCalled();
  });

  it('accepts any office the group lists for a schedule made before offices were stored, as before', async () => {
    const result = await call(LEGACY_SCHEDULE, NORTHSIDE);
    expect(result.statusCode).toBe(200);
    expect(getSlotAtLocationId(JSON.parse(result.body) as Slot)).toBe(NORTHSIDE);
  });

  it('takes only a Location id, never a path or query', async () => {
    const result = await call(RIVERSIDE_SCHEDULE, `${RIVERSIDE}/_history/1`);
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    expect(fhir.get).not.toHaveBeenCalled();
  });
});
