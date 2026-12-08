import { APIGatewayProxyResult } from 'aws-lambda';
import {
  ELIGIBILITY_CONFIG_EDIT_ROLES,
  ELIGIBILITY_CONFIG_VIEW_ROLES,
} from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import { RoleType } from 'utils/lib/types/api/user.types';
import { APIErrorCode, NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const { mockOystehr, mockRequireUserWithRole } = vi.hoisted(() => ({
  mockOystehr: { fhir: { search: vi.fn(), create: vi.fn(), update: vi.fn() } },
  mockRequireUserWithRole: vi.fn(),
}));

vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: vi.fn(() => mockOystehr),
}));

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m-token'),
  requireUserWithRole: mockRequireUserWithRole,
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

import { index as updateRaw } from '../../src/ehr/eligibility-config/admin-update-eligibility-config/index';
import { index as getRaw } from '../../src/ehr/eligibility-config/get-eligibility-config/index';

const get = getRaw as unknown as ZambdaHandler;
const update = updateRaw as unknown as ZambdaHandler;

const secrets = { ENVIRONMENT: 'development' };
const makeInput = (body: Record<string, unknown>): ZambdaInput => ({
  headers: { Authorization: 'Bearer caller-token' },
  body: JSON.stringify(body),
  secrets,
});

describe('eligibility config endpoints - caller role', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUserWithRole.mockRejectedValue(NOT_AUTHORIZED);
  });

  it('get-eligibility-config rejects a caller without an EHR role before reading the config', async () => {
    const result = await get(makeInput({}));

    expect(result.statusCode).toBe(401);
    expect(JSON.parse(result.body).code).toBe(APIErrorCode.NOT_AUTHORIZED);
    expect(mockRequireUserWithRole).toHaveBeenCalledWith('caller-token', secrets, ELIGIBILITY_CONFIG_VIEW_ROLES);
    expect(mockOystehr.fhir.search).not.toHaveBeenCalled();
  });

  it('lets billing admins read the config that drives Payment Considerations', () => {
    expect(ELIGIBILITY_CONFIG_VIEW_ROLES).toContain(RoleType.BillingAdmin);
  });

  it('admin-update-eligibility-config rejects a non-admin before saving', async () => {
    const result = await update(makeInput({ shortListCodes: ['98'], primaryCode: '98' }));

    expect(result.statusCode).toBe(401);
    expect(mockRequireUserWithRole).toHaveBeenCalledWith('caller-token', secrets, ELIGIBILITY_CONFIG_EDIT_ROLES);
    expect(mockOystehr.fhir.update).not.toHaveBeenCalled();
    expect(mockOystehr.fhir.create).not.toHaveBeenCalled();
  });
});
