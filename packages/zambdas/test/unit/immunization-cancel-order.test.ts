import { APIGatewayProxyResult } from 'aws-lambda';
import { MedicationAdministration } from 'fhir/r4b';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';
import { createMockSecrets, createMockZambdaInput } from './validate-request-parameters/helpers';

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const { mockOystehr, mockGetMyPractitionerId } = vi.hoisted(() => ({
  mockOystehr: { fhir: { get: vi.fn(), transaction: vi.fn() } },
  mockGetMyPractitionerId: vi.fn(),
}));

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
}));

vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  createClinicalOystehrClient: vi.fn(() => mockOystehr),
}));

vi.mock('../../src/billing/shared', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  createBillingClient: vi.fn(() => ({})),
}));

vi.mock('../../src/shared/practitioners', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  getMyPractitionerId: (...args: unknown[]) => mockGetMyPractitionerId(...args),
}));

vi.mock('../../src/shared/medication-order-delete', () => ({
  makeOrderDeleteRequests: vi.fn(async () => ({ requests: [], retainedCptCodes: [], billingReviewRequired: false })),
}));

vi.mock('../../src/ehr/immunization/vaccine-stock', () => ({
  syncVaccineStock: vi.fn(async () => ({})),
}));

vi.mock('../../src/shared/sentry', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

import { index as rawIndex } from '../../src/ehr/immunization/cancel-order';

const cancelOrder = rawIndex as unknown as ZambdaHandler;

const order: MedicationAdministration = {
  resourceType: 'MedicationAdministration',
  id: 'order-1',
  status: 'completed',
  subject: { reference: 'Patient/p-1' },
  effectiveDateTime: '2026-12-01T15:00:00Z',
};

const request = (): ZambdaInput => createMockZambdaInput({ orderId: 'order-1' }, { secrets: createMockSecrets() });

describe('cancel-immunization-order - the caller and the order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOystehr.fhir.get.mockResolvedValue(order);
    mockOystehr.fhir.transaction.mockResolvedValue({ resourceType: 'Bundle', entry: [] });
  });

  it('reads the order while the caller is being looked up', async () => {
    let resolveCaller: (practitionerId: string) => void = () => undefined;
    mockGetMyPractitionerId.mockReturnValue(new Promise((resolve) => (resolveCaller = resolve)));

    const response = cancelOrder(request());
    await vi.waitFor(() =>
      expect(mockOystehr.fhir.get).toHaveBeenCalledWith({ resourceType: 'MedicationAdministration', id: 'order-1' })
    );
    resolveCaller('pr-1');

    expect((await response).statusCode).toBe(200);
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(1);
  });

  it('reports a failed caller lookup ahead of a missing order, and writes nothing', async () => {
    mockGetMyPractitionerId.mockRejectedValue(new Error('No practitioner for this user'));
    mockOystehr.fhir.get.mockRejectedValue(Object.assign(new Error('Resource not found'), { code: 404 }));

    await expect(cancelOrder(request())).rejects.toThrow('No practitioner for this user');
    expect(mockOystehr.fhir.transaction).not.toHaveBeenCalled();
  });
});
