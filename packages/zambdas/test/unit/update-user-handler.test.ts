import type { APIGatewayProxyResult } from 'aws-lambda';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

// update-user writes two things: the Oystehr user (roles, profile) and the user's Practitioner. These tests cover
// the first, and the order the two are reported in when the user update fails.

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const PRACTITIONER_ID = 'practitioner-abc';
const ROLES = [
  { id: 'role-admin', name: 'Administrator' },
  { id: 'role-provider', name: 'Provider' },
  { id: 'role-staff', name: 'Staff' },
  { id: 'role-inactive', name: 'Inactive' },
];

const mockUserGet = vi.fn();
const mockUserUpdate = vi.fn();
const mockRoleList = vi.fn();
const mockFhirGet = vi.fn();
const mockFhirCreate = vi.fn();
const mockFhirUpdate = vi.fn();
const mockFhirDelete = vi.fn();

const mockOystehrClient = {
  user: { get: mockUserGet, update: mockUserUpdate },
  role: { list: mockRoleList },
  fhir: { get: mockFhirGet, create: mockFhirCreate, update: mockFhirUpdate, delete: mockFhirDelete },
};

vi.mock('../../src/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
    getUser: vi.fn().mockResolvedValue({ id: 'admin-user', roles: [{ id: 'role-admin', name: 'Administrator' }] }),
  };
});

vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createClinicalOystehrClient: vi.fn(() => mockOystehrClient),
  };
});

vi.mock('../../src/shared/sentry', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
  };
});

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

let handler!: ZambdaHandler;

const makeInput = (body: Record<string, unknown>): ZambdaInput => ({
  headers: { Authorization: 'Bearer admin-token' },
  body: JSON.stringify({ userId: USER_ID, ...body }),
  secrets: { ENVIRONMENT: 'testing' },
});

describe('update-user', () => {
  beforeAll(async () => {
    ({ index: handler } = (await import('../../src/ehr/update-user/index')) as { index: ZambdaHandler });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockUserGet.mockResolvedValue({ id: USER_ID, profile: `Practitioner/${PRACTITIONER_ID}`, roles: [] });
    mockUserUpdate.mockResolvedValue({ id: USER_ID });
    mockRoleList.mockResolvedValue(ROLES);
    mockFhirGet.mockResolvedValue({ resourceType: 'Practitioner', id: PRACTITIONER_ID });
    mockFhirUpdate.mockResolvedValue({});
    mockFhirDelete.mockResolvedValue({});
  });

  it('gives the user the roles an admin selected, by their ids', async () => {
    const result = await handler(makeInput({ selectedRoles: ['Provider', 'Staff'] }));

    expect(result.statusCode).toBe(200);
    expect(mockUserUpdate).toHaveBeenCalledTimes(1);
    expect(mockUserUpdate).toHaveBeenCalledWith({ id: USER_ID, roles: ['role-provider', 'role-staff'] });
  });

  it('never assigns the Inactive role, so saving an inactive user reactivates them', async () => {
    await handler(makeInput({ selectedRoles: ['Provider', 'Inactive'] }));

    expect(mockUserUpdate).toHaveBeenCalledWith({ id: USER_ID, roles: ['role-provider'] });
  });

  it('points a self-registered user at the Practitioner created for them', async () => {
    mockUserGet.mockResolvedValue({ id: USER_ID, profile: 'Patient/patient-1', roles: [] });
    mockFhirCreate.mockResolvedValue({ resourceType: 'Practitioner', id: 'practitioner-new' });
    mockFhirGet.mockResolvedValue({ resourceType: 'Practitioner', id: 'practitioner-new' });

    await handler(makeInput({ selectedRoles: ['Staff'] }));

    expect(mockUserUpdate).toHaveBeenCalledWith({
      id: USER_ID,
      roles: ['role-staff'],
      profile: 'Practitioner/practitioner-new',
    });
    expect(mockFhirDelete).toHaveBeenCalledWith({ resourceType: 'Patient', id: 'patient-1' });
  });

  it('reports a user update that failed only after the Practitioner has been saved', async () => {
    mockUserUpdate.mockRejectedValue(Object.assign(new Error('Forbidden'), { code: 403 }));

    await expect(handler(makeInput({ selectedRoles: ['Provider'], firstName: 'Ada' }))).rejects.toThrow(
      'Failed to update user'
    );

    expect(mockFhirUpdate).toHaveBeenCalledTimes(1);
    expect(mockFhirUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: PRACTITIONER_ID, name: [{ given: ['Ada'] }] })
    );
  });

  it('reports a Practitioner save that failed ahead of a user update that also failed', async () => {
    mockUserUpdate.mockRejectedValue(new Error('Forbidden'));
    mockFhirUpdate.mockRejectedValue(new Error('Practitioner is locked'));

    await expect(handler(makeInput({ selectedRoles: ['Provider'] }))).rejects.toThrow('Practitioner is locked');
  });
});
