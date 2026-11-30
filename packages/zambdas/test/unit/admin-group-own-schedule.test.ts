import { APIGatewayProxyResult } from 'aws-lambda';
import { CodeableConcept, HealthcareService, Schedule } from 'fhir/r4b';
import {
  GROUP_ALL_LOCATIONS_SYSTEM,
  SCHEDULE_AT_LOCATION_EXTENSION_URL,
  SCHEDULE_DISPLAY_NAME_EXTENSION_URL,
  SCHEDULE_STRATEGY_SYSTEM,
} from 'utils/lib/fhir/constants';
import { ADMIN_TIER_ROLES } from 'utils/lib/types/api/user.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { BLANK_SCHEDULE_JSON_TEMPLATE } from 'utils/lib/utils/scheduleUtils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const { callerHasRole, fhir } = vi.hoisted(() => ({
  callerHasRole: vi.fn(),
  fhir: { get: vi.fn(), patch: vi.fn(), create: vi.fn(), search: vi.fn() },
}));

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  callerHasRole,
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m-token'),
}));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: vi.fn(() => ({ fhir })),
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

import { index as createGroupRaw } from '../../src/ehr/admin-create-group/index';
import { index as updateGroupRaw } from '../../src/ehr/admin-update-group/index';
import { index as createScheduleRaw } from '../../src/ehr/schedules/create-schedule/index';
import { index as toggleScheduleActiveRaw } from '../../src/ehr/schedules/toggle-schedule-active/index';

type Handler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const createGroup = createGroupRaw as unknown as Handler;
const updateGroup = updateGroupRaw as unknown as Handler;
const createSchedule = createScheduleRaw as unknown as Handler;
const toggleScheduleActive = toggleScheduleActiveRaw as unknown as Handler;

const GROUP_ID = '00000000-0000-4000-8000-0000000000c1';
const LOCATION_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_LOCATION_ID = '00000000-0000-4000-8000-0000000000a2';

const strategyOf = (characteristic: CodeableConcept[] | undefined): string | undefined =>
  characteristic?.flatMap((cc) => cc.coding ?? []).find((c) => c.system === SCHEDULE_STRATEGY_SYSTEM)?.code;
const allLocationsOf = (characteristic: CodeableConcept[] | undefined): string | undefined =>
  characteristic?.flatMap((cc) => cc.coding ?? []).find((c) => c.system === GROUP_ALL_LOCATIONS_SYSTEM)?.code;

const ownGroup = (): HealthcareService => ({
  resourceType: 'HealthcareService',
  id: GROUP_ID,
  active: true,
  name: 'Lab',
  location: [{ reference: `Location/${LOCATION_ID}` }],
  characteristic: [
    { coding: [{ system: GROUP_ALL_LOCATIONS_SYSTEM, code: 'false' }] },
    { coding: [{ system: SCHEDULE_STRATEGY_SYSTEM, code: 'owns', display: 'Owns' }] },
  ],
});

const makeInput = (body: Record<string, unknown>): ZambdaInput => ({
  headers: { Authorization: 'Bearer caller-token' },
  body: JSON.stringify(body),
  secrets: { ENVIRONMENT: 'local' },
});

/** The characteristic the last patch wrote. */
const patchedCharacteristic = (): CodeableConcept[] | undefined =>
  fhir.patch.mock.calls.at(-1)?.[0].operations.find((op: { path: string }) => op.path === '/characteristic')?.value;

beforeEach(() => {
  vi.clearAllMocks();
  callerHasRole.mockResolvedValue(true);
  fhir.get.mockImplementation(async ({ resourceType, id }: { resourceType: string; id: string }) =>
    resourceType === 'HealthcareService' ? ownGroup() : { resourceType, id, name: 'Los Angeles', status: 'active' }
  );
  fhir.patch.mockImplementation(async ({ id }: { id: string }) => ({ ...ownGroup(), id }));
  fhir.create.mockImplementation(async (resource: Schedule) => ({ ...resource, id: 'new-schedule' }));
  fhir.search.mockResolvedValue({ unbundle: () => [] });
});

describe('admin-update-group: the strategy the admin picked', () => {
  it("saving an own-schedule group's page without changing the choice keeps it on its own schedule", async () => {
    // What the group page sends on Save for an own-schedule group.
    const result = await updateGroup(
      makeInput({
        groupId: GROUP_ID,
        name: 'Lab',
        slug: 'lab',
        locationIds: [LOCATION_ID],
        supportedCategoryHsIds: [],
        assignmentMode: 'anonymous',
        allLocations: false,
        strategy: 'owns',
      })
    );
    expect(result.statusCode).toBe(200);
    expect(strategyOf(patchedCharacteristic())).toBe('owns');
  });

  it('a save that does not mention the strategy never resets an own-schedule group to pooling', async () => {
    const result = await updateGroup(makeInput({ groupId: GROUP_ID, assignmentMode: 'provider' }));
    expect(result.statusCode).toBe(200);
    expect(strategyOf(patchedCharacteristic())).toBe('owns');
  });

  it('switches between pooling and the own schedule, and leaves the all-locations flag as sent', async () => {
    await updateGroup(makeInput({ groupId: GROUP_ID, strategy: 'pools-providers', allLocations: true }));
    expect(strategyOf(patchedCharacteristic())).toBe('pools-providers');
    expect(allLocationsOf(patchedCharacteristic())).toBe('true');
  });

  it('allows only owns and pools-providers from Admin', async () => {
    const result = await updateGroup(makeInput({ groupId: GROUP_ID, strategy: 'pools-all' }));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    expect(fhir.patch).not.toHaveBeenCalled();
  });

  it('refuses a caller without the admin role', async () => {
    callerHasRole.mockResolvedValue(false);
    const result = await updateGroup(makeInput({ groupId: GROUP_ID, strategy: 'owns' }));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.NOT_AUTHORIZED);
    expect(fhir.get).not.toHaveBeenCalled();
  });

  it('an own-schedule group keeps its offices through a switch to all providers and back', async () => {
    // The Chrome check: the group page sends the offices it loaded and reloads the group after each save.
    let stored = ownGroup();
    fhir.get.mockImplementation(async () => stored);
    fhir.patch.mockImplementation(async ({ operations }: { operations: { path: string; value: unknown }[] }) => {
      stored = { ...stored };
      for (const op of operations) (stored as unknown as Record<string, unknown>)[op.path.slice(1)] = op.value;
      return stored;
    });
    const pageSave = (composition: 'all' | 'own'): Promise<APIGatewayProxyResult> =>
      updateGroup(
        makeInput({
          groupId: GROUP_ID,
          name: 'Lab',
          slug: 'lab',
          locationIds: (stored.location ?? []).map((l) => l.reference!.replace('Location/', '')),
          supportedCategoryHsIds: [],
          assignmentMode: 'anonymous',
          allLocations: composition === 'all',
          strategy: composition === 'own' ? 'owns' : 'pools-providers',
        })
      );
    expect((await pageSave('all')).statusCode).toBe(200);
    expect((await pageSave('own')).statusCode).toBe(200);
    expect(strategyOf(stored.characteristic)).toBe('owns');
    expect(stored.location).toEqual([{ reference: `Location/${LOCATION_ID}` }]);
  });
});

describe('group and schedule saves are open to the same roles as saving provider hours', () => {
  it('admin-create-group, admin-update-group, create-schedule and toggle-schedule-active allow Administrator, Manager and Customer Support', async () => {
    await createGroup(makeInput({ name: 'Lab', allLocations: false }));
    await updateGroup(makeInput({ groupId: GROUP_ID, assignmentMode: 'provider' }));
    await createSchedule(
      makeInput({
        scheduleId: 'new',
        ownerId: GROUP_ID,
        ownerType: 'HealthcareService',
        schedule: BLANK_SCHEDULE_JSON_TEMPLATE.schedule,
        timezone: 'America/New_York',
        displayName: 'Lab',
      })
    );
    await toggleScheduleActive(makeInput({ scheduleId: GROUP_ID, active: false }));
    expect(callerHasRole).toHaveBeenCalledTimes(4);
    for (const call of callerHasRole.mock.calls) {
      expect(call[2]).toEqual(ADMIN_TIER_ROLES);
    }
  });
});

describe('admin-create-group: "No one: the group has its own schedule"', () => {
  it('writes the owns strategy when asked, pools-providers otherwise', async () => {
    await createGroup(makeInput({ name: 'Lab', allLocations: false, strategy: 'owns' }));
    expect(strategyOf(fhir.create.mock.calls[0][0].characteristic)).toBe('owns');
    await createGroup(makeInput({ name: 'Peds', allLocations: true }));
    expect(strategyOf(fhir.create.mock.calls[1][0].characteristic)).toBe('pools-providers');
  });

  it('rejects any other strategy', async () => {
    const result = await createGroup(makeInput({ name: 'Lab', allLocations: false, strategy: 'pools-locations' }));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    expect(fhir.create).not.toHaveBeenCalled();
  });
});

describe("create-schedule: a group's own schedule", () => {
  const body = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    scheduleId: 'new',
    ownerId: GROUP_ID,
    ownerType: 'HealthcareService',
    schedule: BLANK_SCHEDULE_JSON_TEMPLATE.schedule,
    timezone: 'America/New_York',
    ...extra,
  });

  it('creates the Schedule for the group with its name, and adds a new office to the group', async () => {
    const result = await createSchedule(
      makeInput(body({ displayName: ' Lab @ New York ', locationId: OTHER_LOCATION_ID }))
    );
    expect(result.statusCode).toBe(200);
    const created: Schedule = fhir.create.mock.calls[0][0];
    expect(created.actor).toEqual([{ reference: `HealthcareService/${GROUP_ID}` }]);
    expect(created.extension?.find((e) => e.url === SCHEDULE_DISPLAY_NAME_EXTENSION_URL)?.valueString).toBe(
      'Lab @ New York'
    );
    // The schedule keeps the office it was set up at, so booking and the Day view place it there only.
    expect(created.extension?.find((e) => e.url === SCHEDULE_AT_LOCATION_EXTENSION_URL)?.valueReference).toEqual({
      reference: `Location/${OTHER_LOCATION_ID}`,
    });
    expect(fhir.patch).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceType: 'HealthcareService',
        id: GROUP_ID,
        operations: [
          {
            op: 'replace',
            path: '/location',
            value: [{ reference: `Location/${LOCATION_ID}` }, { reference: `Location/${OTHER_LOCATION_ID}` }],
          },
        ],
      })
    );
  });

  it('leaves the group alone when it already lists the office', async () => {
    await createSchedule(makeInput(body({ displayName: 'Lab @ Los Angeles', locationId: LOCATION_ID })));
    expect(fhir.create).toHaveBeenCalledTimes(1);
    expect(fhir.patch).not.toHaveBeenCalled();
  });

  it('checks the ids and the owner type, and the caller role', async () => {
    let result = await createSchedule(makeInput(body({ ownerId: 'HealthcareService/x?_include=*' })));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_RESOURCE_ID);
    result = await createSchedule(makeInput(body({ locationId: 'not-a-uuid' })));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_RESOURCE_ID);
    result = await createSchedule(makeInput(body({ ownerId: LOCATION_ID, ownerType: 'Location', displayName: 'x' })));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.INVALID_INPUT);
    callerHasRole.mockResolvedValue(false);
    result = await createSchedule(makeInput(body()));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.NOT_AUTHORIZED);
    expect(fhir.create).not.toHaveBeenCalled();
  });
});
