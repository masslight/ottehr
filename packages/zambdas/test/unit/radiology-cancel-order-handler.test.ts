import { APIGatewayProxyResult } from 'aws-lambda';
import { ServiceRequest } from 'fhir/r4b';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const { mockOystehr } = vi.hoisted(() => ({
  mockOystehr: {
    fhir: {
      get: vi.fn(),
      patch: vi.fn(),
    },
  },
}));

vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createClinicalOystehrClient: vi.fn(() => mockOystehr),
  };
});

vi.mock('../../src/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
  };
});

vi.mock('@sentry/node-core/light', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    init: vi.fn(),
    isInitialized: vi.fn(() => true),
    setTag: vi.fn(),
    setTags: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
  };
});

import { FHIR_EXTENSION } from 'utils/lib/fhir/constants';
import { index as cancelRadiologyOrderRaw } from '../../src/ehr/radiology/cancel-order/index';

const cancelRadiologyOrder = cancelRadiologyOrderRaw as unknown as ZambdaHandler;

const SERVICE_REQUEST_ID = '123e4567-e89b-12d3-a456-426614174000';

// A project without an AdvaPACS integration: no ADVAPACS_* secrets at all.
const secretsWithoutAdvaPacs = {
  AUTH0_ENDPOINT: 'https://auth.example.com',
  AUTH0_CLIENT: 'client',
  AUTH0_SECRET: 'secret',
  AUTH0_AUDIENCE: 'audience',
  FHIR_API: 'https://fhir.example.com',
  PROJECT_API: 'https://project-api.example.com',
  ENVIRONMENT: 'local',
};

const input: ZambdaInput = {
  headers: { Authorization: 'Bearer caller-token' },
  body: JSON.stringify({ serviceRequestId: SERVICE_REQUEST_ID }),
  secrets: secretsWithoutAdvaPacs,
};

const makeServiceRequest = (external: boolean): ServiceRequest => ({
  resourceType: 'ServiceRequest',
  id: SERVICE_REQUEST_ID,
  meta: { tag: [{ system: 'https://fhir.ottehr.com/CodeSystem/order-type', code: 'radiology' }] },
  status: 'active',
  intent: 'order',
  subject: { reference: 'Patient/patient-1' },
  extension: external ? [{ url: FHIR_EXTENSION.ServiceRequest.externalRadiologyOrder.url, valueBoolean: true }] : [],
});

describe('radiology-cancel-order handler without AdvaPACS secrets', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('cancels an external order without contacting AdvaPACS', async () => {
    const serviceRequest = makeServiceRequest(true);
    mockOystehr.fhir.get.mockResolvedValue(serviceRequest);
    mockOystehr.fhir.patch.mockResolvedValue({ ...serviceRequest, status: 'revoked' });

    const result = await cancelRadiologyOrder(input);

    expect(result.statusCode).toBe(204);
    expect(mockOystehr.fhir.patch).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceType: 'ServiceRequest',
        id: SERVICE_REQUEST_ID,
        operations: expect.arrayContaining([{ op: 'replace', path: '/status', value: 'revoked' }]),
      })
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses to cancel an AdvaPACS order and leaves it untouched', async () => {
    mockOystehr.fhir.get.mockResolvedValue(makeServiceRequest(false));

    const result = await cancelRadiologyOrder(input);

    expect(result.statusCode).toBe(500);
    expect(mockOystehr.fhir.patch).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
