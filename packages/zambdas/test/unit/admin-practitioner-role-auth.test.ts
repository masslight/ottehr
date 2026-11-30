import { APIGatewayProxyResult } from 'aws-lambda';
import { ADMIN_TIER_ROLES, RoleType } from 'utils/lib/types/api/user.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const { callerHasRole, checkOrCreateM2MClientToken, fhir } = vi.hoisted(() => ({
  callerHasRole: vi.fn(),
  checkOrCreateM2MClientToken: vi.fn(),
  fhir: { get: vi.fn(), patch: vi.fn(), create: vi.fn(), search: vi.fn(), transaction: vi.fn() },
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
vi.mock('../../src/ehr/admin-practitioner-role-shared/check-conflict', () => ({
  checkPractitionerRoleConflict: vi.fn().mockResolvedValue(null),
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

import { index as createRoleRaw } from '../../src/ehr/admin-create-practitioner-role/index';
import { index as setRoleActiveRaw } from '../../src/ehr/admin-set-practitioner-role-active/index';
import { index as updateRoleRaw } from '../../src/ehr/admin-update-practitioner-role/index';

type Handler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const createRole = createRoleRaw as unknown as Handler;
const updateRole = updateRoleRaw as unknown as Handler;
const setRoleActive = setRoleActiveRaw as unknown as Handler;

const ROLE_ID = '00000000-0000-4000-8000-0000000000b1';
const PRACTITIONER_ID = '00000000-0000-4000-8000-0000000000d1';
const LOCATION_ID = '00000000-0000-4000-8000-0000000000a1';

const makeInput = (body: Record<string, unknown>): ZambdaInput => ({
  headers: { Authorization: 'Bearer caller-token' },
  body: JSON.stringify(body),
  secrets: { ENVIRONMENT: 'local' },
});
const bundle = (resources: unknown[]): { entry: { resource: unknown }[]; unbundle: () => unknown[] } => ({
  entry: resources.map((resource) => ({ resource })),
  unbundle: () => resources,
});

const endpoints: { name: string; call: () => Promise<APIGatewayProxyResult> }[] = [
  {
    name: 'admin-create-practitioner-role',
    call: () =>
      createRole(
        makeInput({
          practitionerId: PRACTITIONER_ID,
          locationId: LOCATION_ID,
          categoryHealthcareServiceIds: [],
          timezone: 'America/New_York',
        })
      ),
  },
  { name: 'admin-update-practitioner-role', call: () => updateRole(makeInput({ roleId: ROLE_ID, displayName: 'X' })) },
  {
    name: 'admin-set-practitioner-role-active',
    call: () => setRoleActive(makeInput({ roleId: ROLE_ID, active: false })),
  },
];

const fhirCallCount = (): number =>
  Object.values(fhir).reduce((sum, fn) => sum + fn.mock.calls.length, 0) +
  checkOrCreateM2MClientToken.mock.calls.length;

beforeEach(() => {
  vi.clearAllMocks();
  checkOrCreateM2MClientToken.mockResolvedValue('m2m-token');
  fhir.get.mockResolvedValue({
    resourceType: 'PractitionerRole',
    id: ROLE_ID,
    practitioner: { reference: `Practitioner/${PRACTITIONER_ID}` },
    location: [{ reference: `Location/${LOCATION_ID}` }],
  });
  fhir.search.mockResolvedValue(bundle([{ resourceType: 'Schedule', id: 's-1' }]));
  fhir.patch.mockResolvedValue({ resourceType: 'PractitionerRole', id: ROLE_ID });
  fhir.transaction.mockResolvedValue({
    entry: [
      { resource: { resourceType: 'PractitionerRole', id: ROLE_ID } },
      { resource: { resourceType: 'Schedule', id: 's-1' } },
    ],
  });
});

describe('practitioner-role admin endpoints: server role check', () => {
  it.each(endpoints)('$name refuses a caller without an admin-tier role, before any FHIR call', async ({ call }) => {
    callerHasRole.mockResolvedValue(false);
    const result = await call();
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.NOT_AUTHORIZED);
    expect(fhirCallCount()).toBe(0);
    expect(callerHasRole).toHaveBeenCalledWith('Bearer caller-token', expect.anything(), ADMIN_TIER_ROLES);
  });

  it.each(endpoints)('$name lets an Administrator, Manager or Customer Support caller through', async ({ call }) => {
    callerHasRole.mockResolvedValue(true);
    const result = await call();
    expect(result.statusCode).toBe(200);
    expect(fhir.patch.mock.calls.length + fhir.transaction.mock.calls.length).toBeGreaterThan(0);
  });

  it('ADMIN_TIER_ROLES covers Administrator, Manager and Customer Support', () => {
    expect([...ADMIN_TIER_ROLES].sort()).toEqual(
      [RoleType.Administrator, RoleType.CustomerSupport, RoleType.Manager].sort()
    );
  });

  it('admin-set-practitioner-role-active rejects a roleId that is not a UUID, before any FHIR call', async () => {
    callerHasRole.mockResolvedValue(true);
    const result = await setRoleActive(makeInput({ roleId: `${ROLE_ID},PractitionerRole/other`, active: false }));
    expect(result.statusCode).toBe(400);
    expect(fhirCallCount()).toBe(0);
  });
});
