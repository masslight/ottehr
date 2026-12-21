import Oystehr from '@oystehr/sdk';
import { Organization, Practitioner } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { BILLING_PROVIDER_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import { performEffect } from '../../../src/billing/check-eligibility/index';
import { complexValidation } from '../../../src/billing/check-eligibility/validation';

const provider: Practitioner = {
  resourceType: 'Practitioner',
  id: 'prov-1',
  meta: { versionId: '3' },
  name: [{ given: ['John'], family: 'Smith' }],
};

const org: Organization = {
  resourceType: 'Organization',
  id: 'org-prov-1',
  meta: { versionId: '3' },
  name: 'NADIR',
};

function makeOystehr(
  existing: Practitioner | Organization = provider,
  ...others: (Practitioner | Organization)[]
): {
  oystehr: Oystehr;
  search: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  transaction: ReturnType<typeof vi.fn>;
  eligibilityCheck: ReturnType<typeof vi.fn>;
} {
  const search = vi
    .fn()
    .mockResolvedValue({ unbundle: () => [structuredClone(existing), ...others.map((p) => structuredClone(p))] });
  const create = vi.fn().mockImplementation((resource: Practitioner | Organization) => Promise.resolve(resource));
  const update = vi.fn().mockImplementation((resource: Practitioner | Organization) => Promise.resolve(resource));
  const transaction = vi.fn().mockResolvedValue({ entry: [] });
  const eligibilityCheck = vi.fn().mockResolvedValue({ resourceType: 'CoverageEligibilityResponse', id: 'cer-1' });
  const oystehr = {
    fhir: { search, create, update, transaction },
    rcm: { eligibilityCheck, constructPayerUrl: () => '' },
  } as unknown as Oystehr;
  return { oystehr, search, create, update, transaction, eligibilityCheck };
}

const mockGetAllBillingProviders = vi.fn();
vi.mock('../../../src/billing/shared', async (importOriginal) => ({
  ...(await importOriginal()),
  getAllBillingProviders: (...args: unknown[]) => mockGetAllBillingProviders(...args),
}));

const mockGetPatientCoverages = vi.fn();
vi.mock('../../../src/billing/get-patient-coverages', async (importOriginal) => ({
  ...(await importOriginal()),
  getPatientCoverages: (...args: unknown[]) => mockGetPatientCoverages(...args),
}));

describe('check-eligibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  describe('complexValidation', () => {
    it('throws on unsuccessful lookups', async () => {
      mockGetAllBillingProviders
        .mockRejectedValueOnce('getAllBillingProviders error')
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([org]);
      mockGetPatientCoverages
        .mockRejectedValueOnce('getPatientCoverages error')
        .mockRejectedValueOnce('getPatientCoverages error')
        .mockRejectedValueOnce('getPatientCoverages error');

      const { oystehr } = makeOystehr();
      await expect(() =>
        complexValidation(oystehr, {
          billingProviderRef: undefined,
          coverageType: 'primary',
          patientId: 'patient-1',
          secrets: {},
        })
      ).rejects.toThrow('getAllBillingProviders error');
      await expect(() =>
        complexValidation(oystehr, {
          billingProviderRef: undefined,
          coverageType: 'primary',
          patientId: 'patient-1',
          secrets: {},
        })
      ).rejects.toThrow(BILLING_PROVIDER_RESOURCE_NOT_FOUND.message);
      await expect(() =>
        complexValidation(oystehr, {
          billingProviderRef: undefined,
          coverageType: 'primary',
          patientId: 'patient-1',
          secrets: {},
        })
      ).rejects.toThrow('getPatientCoverages error');
    });
    it('throws on missing coverage matching params', async () => {
      mockGetAllBillingProviders.mockResolvedValueOnce([org]);
      mockGetPatientCoverages.mockResolvedValueOnce({ coverages: [] });
      const { oystehr } = makeOystehr();
      await expect(() =>
        complexValidation(oystehr, {
          billingProviderRef: undefined,
          coverageType: 'primary',
          patientId: 'patient-1',
          secrets: {},
        })
      ).rejects.toThrow('The requested Coverage resource could not be found');
    });
    it('succeeds on successful lookups', async () => {
      const cov: BillingCoverageOption = {
        id: 'cov-1',
        insuranceType: 'primary',
        payorFhirId: '1',
        payorId: '1',
        payorName: 'ONE INC',
        status: 'enabled',
        subscriberId: '1',
      };
      mockGetAllBillingProviders.mockResolvedValueOnce([org]);
      mockGetPatientCoverages.mockResolvedValueOnce({ coverages: [cov] });
      const { oystehr } = makeOystehr();
      await expect(
        complexValidation(oystehr, {
          billingProviderRef: undefined,
          coverageType: 'primary',
          patientId: 'patient-1',
          servicedDate: new Date('2026-01-01'),
          secrets: {},
        })
      ).resolves.toEqual({
        patientId: 'patient-1',
        billingProvider: 'Organization/org-prov-1',
        servicedDate: '2026-01-01',
        coverage: cov,
      });
    });
    it('defaults service date to today', async () => {
      const cov: BillingCoverageOption = {
        id: 'cov-1',
        insuranceType: 'primary',
        payorFhirId: '1',
        payorId: '1',
        payorName: 'ONE INC',
        status: 'enabled',
        subscriberId: '1',
      };
      mockGetAllBillingProviders.mockResolvedValueOnce([org]);
      mockGetPatientCoverages.mockResolvedValueOnce({ coverages: [cov] });
      const { oystehr } = makeOystehr();
      await expect(
        complexValidation(oystehr, {
          billingProviderRef: undefined,
          coverageType: 'primary',
          patientId: 'patient-1',
          secrets: {},
        })
      ).resolves.toEqual({
        patientId: 'patient-1',
        billingProvider: 'Organization/org-prov-1',
        servicedDate: DateTime.now().toISODate(),
        coverage: cov,
      });
    });
    it('passes through provided BP reference', async () => {
      const cov: BillingCoverageOption = {
        id: 'cov-1',
        insuranceType: 'primary',
        payorFhirId: '1',
        payorId: '1',
        payorName: 'ONE INC',
        status: 'enabled',
        subscriberId: '1',
      };
      mockGetAllBillingProviders.mockResolvedValueOnce([org]);
      mockGetPatientCoverages.mockResolvedValueOnce({ coverages: [cov] });
      const { oystehr } = makeOystehr();
      await expect(
        complexValidation(oystehr, {
          billingProviderRef: 'Organization/other-org-2',
          coverageType: 'primary',
          patientId: 'patient-1',
          servicedDate: new Date('2026-01-01'),
          secrets: {},
        })
      ).resolves.toEqual({
        patientId: 'patient-1',
        billingProvider: 'Organization/other-org-2',
        servicedDate: '2026-01-01',
        coverage: cov,
      });
    });
  });
  describe('performEffect', () => {
    it('returns early for NIO', async () => {
      const cov: BillingCoverageOption = {
        id: 'cov-1',
        insuranceType: 'primary',
        payorFhirId: '871c0563-24ae-43b7-aec0-232fb8c8c8b2',
        payorId: 'ONE-1',
        payorName: 'ONE INC',
        status: 'enabled',
        subscriberId: '1',
      };
      const { oystehr } = makeOystehr();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
      try {
        await expect(
          performEffect(oystehr, {
            billingProvider: 'Organization/871c0563-24ae-43b7-aec0-232fb8c8c8b2',
            coverage: cov,
            patientId: 'patient-1',
            servicedDate: '2026-01-01',
          })
        ).resolves.toEqual({
          status: InsuranceEligibilityCheckStatus.eligibilityNotChecked,
          dateISO: DateTime.now().toISO(),
        });
      } finally {
        vi.useRealTimers();
      }
    });
    it('creates CER and makes eligibility check request', async () => {
      const cov: BillingCoverageOption = {
        id: 'cov-1',
        insuranceType: 'primary',
        payorFhirId: '1',
        payorId: '1',
        payorName: 'ONE INC',
        status: 'enabled',
        subscriberId: '1',
      };
      const { oystehr, create, eligibilityCheck } = makeOystehr();
      create.mockResolvedValueOnce({ resourceType: 'CoverageEligibilityRequest', id: 'cerequest-1' });
      // eligibilityCheck.mockResolvedValueOnce({ resourceType: 'CoverageEligibilityResponse', id: 'ceresponse-1' });
      eligibilityCheck.mockRejectedValueOnce('some sdk error');
      await expect(
        performEffect(oystehr, {
          billingProvider: 'Organization/org-prov-1',
          coverage: cov,
          patientId: 'patient-1',
          servicedDate: '2026-01-01',
        })
      ).resolves.toEqual({
        status: InsuranceEligibilityCheckStatus.eligibilityNotChecked,
        dateISO: expect.any(String),
      });
    });
  });
});
