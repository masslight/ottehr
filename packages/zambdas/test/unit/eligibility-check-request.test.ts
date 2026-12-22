import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import { CoverageEligibilityResponse } from 'fhir/r4b';
import { parseCoverageEligibilityResponse } from 'utils/lib/fhir/billing';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseEligibilityCheckResponsePromiseResult } from '../../src/patient/get-eligibility/helpers';
import { prevalidationHandler } from '../../src/patient/get-eligibility/prevalidation-handler';

vi.mock('../../src/patient/get-eligibility/validation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/patient/get-eligibility/validation')>()),
  validateInsuranceRequirements: vi.fn(),
  complexBillingProviderValidation: vi.fn(async () => ({
    primary: { resourceType: 'Organization', id: 'billing-provider-1' },
    secondary: { resourceType: 'Organization', id: 'billing-provider-2' },
  })),
}));

vi.mock('../../src/shared/insurances', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/shared/insurances')>()),
  createInsurancePlanDto: vi.fn(() => ({})),
}));

describe('prevalidationHandler', () => {
  const eligibilityCheck = vi.fn();
  // Each stored CoverageEligibilityRequest comes back with an id, in the order the requests were sent.
  const batch = vi.fn(async ({ requests }: { requests: unknown[] }) => ({
    resourceType: 'Bundle',
    type: 'batch-response',
    entry: requests.map((_request, i) => ({
      resource: { resourceType: 'CoverageEligibilityRequest', id: `cer-${i + 1}` },
    })),
  }));
  const oystehr = {
    rcm: {
      getPayer: vi.fn(async ({ id }: { id: string }) => ({ resourceType: 'Organization', id })),
      eligibilityCheck,
    },
    fhir: { batch },
  } as unknown as Oystehr;

  const response: FhirResourceReturnValue<CoverageEligibilityResponse> = {
    resourceType: 'CoverageEligibilityResponse',
    id: 'cer-response-1',
    status: 'active',
    purpose: ['benefits'],
    patient: { reference: 'Patient/patient-1' },
    created: '2026-01-01T00:00:00.000Z',
    request: { reference: 'CoverageEligibilityRequest/cer-1' },
    outcome: 'complete',
    insurer: { reference: 'Organization/payer-1' },
  };
  const policyHolder = { isPatient: false, firstName: 'Pat', lastName: 'Holder', relationship: 'Parent' };

  beforeEach(() => {
    eligibilityCheck.mockReset();
    batch.mockClear();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has RCM check each stored request with the client it was given', async () => {
    eligibilityCheck.mockResolvedValue(response);

    const result = await prevalidationHandler(
      {
        type: 'prevalidation',
        patientId: 'patient-1',
        primaryInsuranceData: { insuranceId: 'payer-1', memberId: 'member-1' },
        primaryPolicyHolder: { isPatient: true },
        secrets: null,
      },
      oystehr
    );

    expect(eligibilityCheck.mock.calls).toEqual([[{ eligibilityRequestId: 'cer-1' }]]);
    expect(result).toEqual({ primary: { ...parseCoverageEligibilityResponse(response), dateISO: expect.any(String) } });
  });

  it('reports a check RCM refuses as not checked, and still reports the other coverage', async () => {
    eligibilityCheck.mockRejectedValueOnce(new Error('payer not found')).mockResolvedValueOnce(response);

    const result = await prevalidationHandler(
      {
        type: 'prevalidation',
        patientId: 'patient-1',
        primaryInsuranceData: { insuranceId: 'payer-1', memberId: 'member-1' },
        primaryPolicyHolder: policyHolder,
        secondaryInsuranceData: { insuranceId: 'payer-2', memberId: 'member-2' },
        secondaryPolicyHolder: policyHolder,
        secrets: null,
      },
      oystehr
    );

    expect(eligibilityCheck.mock.calls).toEqual([
      [{ eligibilityRequestId: 'cer-1' }],
      [{ eligibilityRequestId: 'cer-2' }],
    ]);
    expect(result.primary?.status).toBe(InsuranceEligibilityCheckStatus.eligibilityNotChecked);
    expect(result.secondary?.status).toBe(parseCoverageEligibilityResponse(response).status);
  });
});

describe('parseEligibilityCheckResponsePromiseResult', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a check that failed as not checked', () => {
    const result = parseEligibilityCheckResponsePromiseResult({ status: 'rejected', reason: new Error('refused') });

    expect(result.status).toBe(InsuranceEligibilityCheckStatus.eligibilityNotChecked);
  });

  it('reports an answer that is not a CoverageEligibilityResponse as not checked', () => {
    const result = parseEligibilityCheckResponsePromiseResult({
      status: 'fulfilled',
      value: null as unknown as CoverageEligibilityResponse,
    });

    expect(result.status).toBe(InsuranceEligibilityCheckStatus.eligibilityNotChecked);
  });
});
