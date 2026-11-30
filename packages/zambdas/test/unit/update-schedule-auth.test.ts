import { APIGatewayProxyResult } from 'aws-lambda';
import { SCHEDULE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { ADMIN_TIER_ROLES } from 'utils/lib/types/api/user.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const { callerHasRole, checkOrCreateM2MClientToken, fhir } = vi.hoisted(() => ({
  callerHasRole: vi.fn(),
  checkOrCreateM2MClientToken: vi.fn(),
  fhir: { get: vi.fn(), update: vi.fn(), patch: vi.fn(), create: vi.fn(), search: vi.fn(), transaction: vi.fn() },
}));

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  callerHasRole,
  checkOrCreateM2MClientToken,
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

import { index as updateScheduleRaw } from '../../src/ehr/schedules/update-schedule/index';

type Handler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const updateSchedule = updateScheduleRaw as unknown as Handler;

const SCHEDULE_ID = '00000000-0000-4000-8000-0000000000c1';
const ROLE_ID = '00000000-0000-4000-8000-0000000000b1';

const makeInput = (body: Record<string, unknown>): ZambdaInput => ({
  headers: { Authorization: 'Bearer caller-token' },
  body: JSON.stringify(body),
  secrets: { ENVIRONMENT: 'local' },
});

const fhirCallCount = (): number =>
  Object.values(fhir).reduce((sum, fn) => sum + fn.mock.calls.length, 0) +
  checkOrCreateM2MClientToken.mock.calls.length;

beforeEach(() => {
  vi.clearAllMocks();
  checkOrCreateM2MClientToken.mockResolvedValue('m2m-token');
  fhir.get.mockImplementation(async ({ resourceType, id }: { resourceType: string; id: string }) =>
    resourceType === 'Schedule'
      ? {
          resourceType: 'Schedule',
          id,
          actor: [{ reference: `PractitionerRole/${ROLE_ID}` }],
          extension: [
            { url: SCHEDULE_EXTENSION_URL, valueString: JSON.stringify({ schedule: {}, scheduleOverrides: {} }) },
          ],
        }
      : { resourceType, id }
  );
  fhir.update.mockImplementation(async (resource: unknown) => resource);
});

const body = { scheduleId: SCHEDULE_ID, slug: 'hijacked-link', closures: [] };

describe('update-schedule: server role check', () => {
  it('refuses a caller without an admin-tier role, before any FHIR call', async () => {
    callerHasRole.mockResolvedValue(false);
    const result = await updateSchedule(makeInput(body));
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.NOT_AUTHORIZED);
    expect(fhirCallCount()).toBe(0);
    expect(callerHasRole).toHaveBeenCalledWith('Bearer caller-token', expect.anything(), ADMIN_TIER_ROLES);
  });

  it('lets an Administrator, Manager or Customer Support caller through', async () => {
    callerHasRole.mockResolvedValue(true);
    const result = await updateSchedule(makeInput(body));
    expect(result.statusCode).toBe(200);
    expect(fhir.update).toHaveBeenCalled();
  });

  it('rejects a scheduleId that is not a UUID even when ownerId/ownerType are sent, before any FHIR call', async () => {
    callerHasRole.mockResolvedValue(true);
    const result = await updateSchedule(
      makeInput({ ...body, scheduleId: '../Patient/x', ownerId: ROLE_ID, ownerType: 'PractitionerRole' })
    );
    expect(result.statusCode).toBe(400);
    expect(fhirCallCount()).toBe(0);
  });
});
