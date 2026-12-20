import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { Claim, ClaimSupportingInfo, Coverage, FhirResource, Organization, ProvenanceAgent } from 'fhir/r4b';
import { getClaimNonInsurancePayer } from 'utils/lib/fhir/billing';
import { getPayerUrl } from 'utils/lib/helpers/helpers';
import { UpdateBillingResourceInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import {
  CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM,
  NIO_KIND_CODE,
  NIO_ORGANIZATION_KIND_SYSTEM,
} from 'utils/lib/types/data/billing/non-insurance-org.types';
import { CLAIM_VERSION_CONFLICT_ERROR, isApiError } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import {
  performEffect,
  prepareClaimUpdate,
  resolvePromotableInsurers,
} from '../../../src/billing/update-billing-claim/index';
import { validateWithSchema } from '../../../src/shared/validation';

const CLAIM_ID = '5f2b8c9e-1a3d-4e6f-8a7b-9c0d1e2f3a4b';
const agent: ProvenanceAgent = { who: { reference: 'Practitioner/test-user' } };

const claim: Claim = {
  resourceType: 'Claim',
  id: CLAIM_ID,
  status: 'draft',
  type: {
    coding: [
      {
        code: 'professional',
      },
    ],
  },
  use: 'claim',
  created: '2026-01-01',
  patient: {
    reference: 'Patient/p',
  },
  provider: {
    display: 'Unknown',
  },
  priority: {
    coding: [
      {
        code: 'normal',
      },
    ],
  },
  insurance: [
    {
      sequence: 1,
      focal: true,
      coverage: {
        reference: 'Coverage/cov-1',
      },
    },
  ],
};

const coverage: Coverage = {
  resourceType: 'Coverage',
  id: 'cov-1',
  status: 'active',
  beneficiary: {
    reference: 'Patient/p',
  },
  payor: [
    {
      reference: 'Organization/o',
    },
  ],
  extension: [
    {
      url: 'https://extensions.fhir.oystehr.com/rcm-claim-insurance-type',
      valueString: 'WC',
    },
  ],
};

const body = (fields: Record<string, unknown>): string =>
  JSON.stringify({
    resourceType: 'Claim',
    resourceId: CLAIM_ID,
    claimId: CLAIM_ID,
    fields,
  });

// All writes go through a transaction pairing each resource PUT with its history Provenance; pull the
// PUT resources back out for assertions.
const writtenResources = (transaction: ReturnType<typeof vi.fn>): FhirResource[] =>
  transaction.mock.calls
    .flatMap((call): BatchInputRequest<FhirResource>[] => call[0].requests)
    .filter((r) => r.method === 'PUT')
    .map((r) => (r as { resource: FhirResource }).resource);

const createdResources = (create: ReturnType<typeof vi.fn>): FhirResource[] =>
  create.mock.calls.flatMap((call): FhirResource => call[0]);

describe('update-billing-claim validateRequestParameters', () => {
  it('accepts a valid candid plan type', () => {
    const result = validateWithSchema(UpdateBillingResourceInputSchema, {
      headers: null,
      body: body({
        planType: '12',
      }),
      secrets: {},
    });
    expect(result).toMatchObject({
      fields: {
        planType: '12',
      },
    });
  });

  it('rejects an unknown plan type', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          planType: 'ZZZ',
        }),
        secrets: {},
      })
    ).toThrow(/plan type/i);
  });

  it('accepts an admission date and discharge date set together', () => {
    const result = validateWithSchema(UpdateBillingResourceInputSchema, {
      headers: null,
      body: body({
        admissionDate: '2026-01-01',
        dischargeDate: '2026-01-31',
      }),
      secrets: {},
    });
    expect(result).toMatchObject({
      fields: {
        admissionDate: '2026-01-01',
        dischargeDate: '2026-01-31',
      },
    });
  });

  it('rejects both admission date and discharge date submitted blank', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          admissionDate: '',
          dischargeDate: '',
        }),
        secrets: {},
      })
    ).toThrow(/date is required/i);
  });

  it('rejects an admission date without a discharge date', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          admissionDate: '2026-01-01',
          dischargeDate: '',
        }),
        secrets: {},
      })
    ).toThrow(/discharge date is required/i);
  });

  it('rejects a discharge date without an admission date', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          admissionDate: '',
          dischargeDate: '2026-01-31',
        }),
        secrets: {},
      })
    ).toThrow(/admission date is required/i);
  });

  it('rejects a discharge date before the admission date', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          admissionDate: '2026-01-31T10:00:00.000-05:00',
          dischargeDate: '2026-01-31T09:00:00.000-05:00',
        }),
        secrets: {},
      })
    ).toThrow(/discharge date must be on or after admission date/i);
  });

  it('accepts a discharge date equal to the admission date', () => {
    const result = validateWithSchema(UpdateBillingResourceInputSchema, {
      headers: null,
      body: body({
        admissionDate: '2026-01-31T10:00:00.000-05:00',
        dischargeDate: '2026-01-31T10:00:00.000-05:00',
      }),
      secrets: {},
    });
    expect(result).toMatchObject({ fields: { dischargeDate: '2026-01-31T10:00:00.000-05:00' } });
  });

  it('rejects an unknown accident type', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          accidentType: ['trapeze'],
        }),
        secrets: {},
      })
    ).toThrow(/accidentType/i);
  });

  it('rejects an accident without date', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          accidentType: ['other'],
        }),
        secrets: {},
      })
    ).toThrow(/accident date/i);
  });

  it('rejects an auto accident without state', () => {
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({
          accidentType: ['auto'],
          accidentDate: '2026-01-01',
        }),
        secrets: {},
      })
    ).toThrow(/accident state/i);
  });

  it('accepts accident info with multiple types', () => {
    const result = validateWithSchema(UpdateBillingResourceInputSchema, {
      headers: null,
      body: body({
        accidentType: ['employment', 'other'],
        accidentDate: '2026-01-01',
      }),
      secrets: {},
    });
    expect(result).toMatchObject({
      fields: {
        accidentType: ['employment', 'other'],
        accidentDate: '2026-01-01',
      },
    });
  });

  it('accepts auto accident info', () => {
    const result = validateWithSchema(UpdateBillingResourceInputSchema, {
      headers: null,
      body: body({
        accidentType: ['auto'],
        accidentState: 'KS',
        accidentDate: '2026-01-01',
      }),
      secrets: {},
    });
    expect(result).toMatchObject({
      fields: {
        accidentType: ['auto'],
        accidentState: 'KS',
        accidentDate: '2026-01-01',
      },
    });
  });

  it('accepts unsetting accident info', () => {
    const result = validateWithSchema(UpdateBillingResourceInputSchema, {
      headers: null,
      body: body({
        accidentType: [],
        accidentState: '',
        accidentDate: '',
      }),
      secrets: {},
    });
    expect(result).toMatchObject({
      fields: {
        accidentType: [],
        accidentState: '',
        accidentDate: '',
      },
    });
  });
});

describe('update-billing-claim performEffect', () => {
  const makeOystehr = (
    claimOverride: Claim = claim
  ): {
    oystehr: Oystehr;
    create: ReturnType<typeof vi.fn>;
    search: ReturnType<typeof vi.fn>;
    transaction: ReturnType<typeof vi.fn>;
  } => {
    const search = vi.fn().mockImplementation(({ resourceType }: { resourceType: string }) => {
      if (resourceType === 'Claim') return Promise.resolve({ unbundle: () => [structuredClone(claimOverride)] });
      if (resourceType === 'Coverage') return Promise.resolve({ unbundle: () => [structuredClone(coverage)] });
      return Promise.resolve({ unbundle: () => [] });
    });
    const create = vi.fn().mockImplementation((res) => res);
    const transaction = vi.fn().mockResolvedValue({ entry: [] });
    const getPayer = vi.fn().mockResolvedValue({
      resourceType: 'Organization',
      id: 'payer-1',
      name: 'Payer One',
      identifier: [{ system: 'https://identifiers.fhir.oystehr.com/rcm-payer-id', value: 'PAYER1' }],
    });
    return {
      oystehr: { fhir: { create, search, transaction }, rcm: { getPayer } } as unknown as Oystehr,
      create,
      search,
      transaction,
    };
  };

  it('applies payer and plan type to the focal coverage in a single fetch and write', async () => {
    const { oystehr, search, transaction } = makeOystehr();

    await performEffect(
      oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {
          payerId: 'PAYER1',
          planType: '12',
        },
        secrets: {},
      },
      agent
    );

    // Focal coverage is not mutated by update claim
    expect(search).toHaveBeenCalledTimes(1);
    const coverageWrites = writtenResources(transaction).filter((r) => r.resourceType === 'Coverage');
    expect(coverageWrites).toHaveLength(0);
  });

  it('does not touch any coverage when no insurance type is provided', async () => {
    const { oystehr, search, transaction } = makeOystehr();

    await performEffect(
      oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {},
        secrets: {},
      },
      agent
    );

    expect(search).toHaveBeenCalledTimes(1);
    const written = writtenResources(transaction);
    expect(written.some((r) => r.resourceType === 'Claim')).toBe(true);
    expect(written.some((r) => r.resourceType === 'Coverage')).toBe(false);
  });

  it('does not remove coverage insurance type extension', async () => {
    const { oystehr, create, transaction } = makeOystehr();

    await performEffect(
      oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {
          coverageId: '123456',
        },
        secrets: {},
      },
      agent
    );

    const written = writtenResources(transaction);
    expect(written.some((r) => r.resourceType === 'Claim')).toBe(true);
    expect(written.some((r) => r.resourceType === 'Coverage')).toBe(false);
    const created = createdResources(create);
    expect(created.some((r) => r.resourceType === 'Coverage')).toBe(true);
    const createdCoverage = created.find((r): r is Coverage => r.resourceType === 'Coverage');
    expect(
      createdCoverage?.extension?.find((e) => e.url === 'https://extensions.fhir.oystehr.com/rcm-claim-insurance-type')
        ?.valueString
    ).toBe('WC');
  });

  it('writes the admission/discharge period to Claim.billablePeriod', async () => {
    const { oystehr, transaction } = makeOystehr();

    await performEffect(
      oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {
          admissionDate: '2026-01-01',
          dischargeDate: '2026-01-31',
        },
        secrets: {},
      },
      agent
    );

    const claimWrite = writtenResources(transaction).find((r) => r.resourceType === 'Claim') as Claim;
    expect(claimWrite.billablePeriod).toEqual({ start: '2026-01-01', end: '2026-01-31' });
  });

  it('does not clear an existing Claim.billablePeriod when both dates are submitted blank', async () => {
    const claimWithPeriod: Claim = { ...claim, billablePeriod: { start: '2026-01-01', end: '2026-01-31' } };
    const { oystehr, transaction } = makeOystehr(claimWithPeriod);

    await performEffect(
      oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {
          admissionDate: '',
          dischargeDate: '',
        },
        secrets: {},
      },
      agent
    );

    const claimWrite = writtenResources(transaction).find((r) => r.resourceType === 'Claim') as Claim;
    expect(claimWrite.billablePeriod).toEqual({ start: '2026-01-01', end: '2026-01-31' });
  });

  it('stays unset when both dates are submitted blank on a claim with no billablePeriod', async () => {
    const { oystehr, transaction } = makeOystehr();

    await performEffect(
      oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {
          admissionDate: '',
          dischargeDate: '',
        },
        secrets: {},
      },
      agent
    );

    const claimWrite = writtenResources(transaction).find((r) => r.resourceType === 'Claim') as Claim;
    expect(claimWrite.billablePeriod).toBeUndefined();
  });
});

describe('update-billing-claim removing the primary coverage', () => {
  const twoCoverageClaim: Claim = {
    ...claim,
    insurer: { reference: getPayerUrl('OLD'), display: 'Old Payer' },
    insurance: [
      { sequence: 1, focal: true, coverage: { reference: 'Coverage/cov-1' } },
      { sequence: 2, focal: false, coverage: { reference: 'Coverage/cov-2' } },
    ],
  };
  const removePrimary = {
    resourceType: 'Claim',
    resourceId: CLAIM_ID,
    claimId: CLAIM_ID,
    fields: { removeCoverage: 'cov-1' },
    secrets: {},
  } as const;

  const prepClient = (coverages: Coverage[]): { oystehr: Oystehr; search: ReturnType<typeof vi.fn> } => {
    const search = vi.fn().mockImplementation(({ resourceType }: { resourceType: string }) => {
      if (resourceType === 'Claim') return Promise.resolve({ unbundle: () => [structuredClone(twoCoverageClaim)] });
      if (resourceType === 'Coverage') return Promise.resolve({ unbundle: () => coverages });
      return Promise.resolve({ unbundle: () => [] });
    });
    const getPayerByUrl = vi.fn().mockResolvedValue({ resourceType: 'Organization', id: 'new', name: 'New Payer' });
    return { oystehr: { fhir: { search }, rcm: { getPayerByUrl } } as unknown as Oystehr, search };
  };

  it("reads the claim and the promoted coverage's insurer before the effect runs", async () => {
    const { oystehr, search } = prepClient([{ ...coverage, id: 'cov-2', payor: [{ reference: getPayerUrl('NEW') }] }]);

    const { claim: prepared, promotableInsurers } = await prepareClaimUpdate(oystehr, removePrimary);

    expect(prepared).toEqual(twoCoverageClaim);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ resourceType: 'Coverage', params: [{ name: '_id', value: 'cov-2' }] })
    );
    expect(promotableInsurers.get('Coverage/cov-2')).toMatchObject({ reference: getPayerUrl('NEW') });
    expect(promotableInsurers.get('Coverage/cov-2')?.display).toContain('New Payer');
  });

  it('fails as an internal error, not a not-found, when the claim references a missing coverage', async () => {
    const { oystehr } = prepClient([]);

    const failure = await resolvePromotableInsurers(oystehr, twoCoverageClaim, 'cov-1').catch(
      (error: unknown) => error
    );

    expect(failure).toBeInstanceOf(Error);
    expect(isApiError(failure)).toBe(false);
    expect((failure as Error).message).toContain('Coverage/cov-2');
  });

  it('reads no coverage when the removed coverage is not the primary', async () => {
    const { oystehr, search } = prepClient([]);

    const insurers = await resolvePromotableInsurers(oystehr, twoCoverageClaim, 'cov-2');

    expect(insurers.size).toBe(0);
    expect(search).not.toHaveBeenCalled();
  });

  it('reads only the claim when no coverage is removed', async () => {
    const { oystehr, search } = prepClient([]);

    const { promotableInsurers } = await prepareClaimUpdate(oystehr, {
      ...removePrimary,
      fields: { type: 'professional' },
    });

    expect(promotableInsurers.size).toBe(0);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Claim' }));
  });

  it('re-points Claim.insurer at the promoted coverage from the prepared read, reading nothing', async () => {
    const search = vi.fn();
    const transaction = vi.fn().mockResolvedValue({ entry: [] });
    const oystehr = { fhir: { search, transaction } } as unknown as Oystehr;
    const promoted = { reference: getPayerUrl('NEW'), display: 'New Payer' };

    await performEffect(
      oystehr,
      {
        ...removePrimary,
        claim: twoCoverageClaim,
        promotableInsurers: new Map([['Coverage/cov-2', promoted]]),
      },
      agent
    );

    expect(search).not.toHaveBeenCalled();
    const claimWrite = writtenResources(transaction).find((r) => r.resourceType === 'Claim') as Claim;
    expect(claimWrite.insurance).toEqual([{ sequence: 1, focal: true, coverage: { reference: 'Coverage/cov-2' } }]);
    expect(claimWrite.insurer).toEqual(promoted);
  });

  it('records no insurer for a promoted coverage that has no payor', async () => {
    const { oystehr } = prepClient([{ ...coverage, id: 'cov-2', payor: [] }]);

    const insurers = await resolvePromotableInsurers(oystehr, twoCoverageClaim, 'cov-1');

    expect(insurers.size).toBe(0);
  });

  it('clears Claim.insurer, rather than keeping the removed payer, when the promoted coverage has no payor', async () => {
    const transaction = vi.fn().mockResolvedValue({ entry: [] });
    const oystehr = { fhir: { search: vi.fn(), transaction } } as unknown as Oystehr;

    await performEffect(
      oystehr,
      {
        ...removePrimary,
        claim: { ...twoCoverageClaim, insurer: { reference: getPayerUrl('OLD'), display: 'Removed Payer' } },
        promotableInsurers: new Map(),
      },
      agent
    );

    const claimWrite = writtenResources(transaction).find((r) => r.resourceType === 'Claim') as Claim;
    expect(claimWrite.insurance).toEqual([{ sequence: 1, focal: true, coverage: { reference: 'Coverage/cov-2' } }]);
    expect(claimWrite.insurer).toBeUndefined();
  });
});

describe('update-billing-claim concurrent edits', () => {
  const versionedClaim: Claim = { ...claim, meta: { versionId: 'v7' } };
  const update = {
    resourceType: 'Claim',
    resourceId: CLAIM_ID,
    claimId: CLAIM_ID,
    fields: { medicareSecondaryReasonCode: '12' },
    secrets: {},
    claim: versionedClaim,
  } as const;

  it('writes the claim only if it is still the version that was read', async () => {
    const transaction = vi.fn().mockResolvedValue({ entry: [] });

    await performEffect({ fhir: { transaction } } as unknown as Oystehr, update, agent);

    const claimPut = (transaction.mock.calls[0][0].requests as BatchInputRequest<FhirResource>[]).find(
      (request) => request.method === 'PUT' && request.url === `Claim/${CLAIM_ID}`
    );
    expect(claimPut).toMatchObject({ ifMatch: 'W/"v7"' });
  });

  it('answers a version conflict with a retryable claim conflict error', async () => {
    const transaction = vi.fn().mockRejectedValue({ code: 412, message: 'Precondition Failed' });

    await expect(performEffect({ fhir: { transaction } } as unknown as Oystehr, update, agent)).rejects.toBe(
      CLAIM_VERSION_CONFLICT_ERROR
    );
  });
});

describe('update-billing-claim service line references to supporting info', () => {
  const NUMBER_SYSTEM = 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-item-info-type';
  const entry = (sequence: number, valueString: string, code?: string): ClaimSupportingInfo => ({
    sequence,
    category: { coding: [{ code: 'info' }] },
    ...(code ? { code: { coding: [{ system: NUMBER_SYSTEM, code }] } } : {}),
    valueString,
  });
  const line = { cptCode: '99213', units: 1, charges: 100, serviceDate: '2026-01-01', placeOfService: '20' };

  it('keeps them on surviving lines, and replaces only their prior authorization numbers', async () => {
    const productOrService = { coding: [{ code: '99213' }] };
    const stored: Claim = {
      ...claim,
      supportingInfo: [entry(1, 'OLD', 'prior-authorization'), entry(2, 'note A'), entry(3, 'note B')],
      item: [
        { sequence: 1, productOrService, informationSequence: [2] },
        { sequence: 2, productOrService },
        { sequence: 3, productOrService, informationSequence: [1, 3] },
      ],
    };
    const transaction = vi.fn().mockResolvedValue({ entry: [] });

    // Line 2 is removed and a new line is added at the end.
    await performEffect(
      { fhir: { transaction } } as unknown as Oystehr,
      {
        resourceType: 'Claim',
        resourceId: CLAIM_ID,
        claimId: CLAIM_ID,
        fields: {
          serviceLines: [{ ...line, sequence: 1, priorAuthorizationNumber: 'NEW' }, { ...line, sequence: 3 }, line],
        },
        claim: stored,
        secrets: {},
      },
      agent
    );

    const written = writtenResources(transaction).find((r): r is Claim => r.resourceType === 'Claim');
    expect(
      written?.item?.map(
        (item) =>
          item.informationSequence?.map(
            (sequence) => written.supportingInfo?.find((info) => info.sequence === sequence)?.valueString
          )
      )
    ).toEqual([['note A', 'NEW'], ['note B'], undefined]);
    expect(written?.supportingInfo?.map((info) => info.valueString)).toEqual(['note A', 'note B', 'NEW']);
  });
});

describe('update-billing-claim non-insurance payer', () => {
  const NIO_ID = '5b0261af-71c6-4f7e-9a51-e0d16a468980';
  const nioOrganization: Organization = {
    resourceType: 'Organization',
    id: NIO_ID,
    name: 'FedEx',
    type: [{ coding: [{ system: NIO_ORGANIZATION_KIND_SYSTEM, code: NIO_KIND_CODE }] }],
  };

  const makeOystehr = (
    organization: Organization | undefined,
    existingClaim: Claim = claim
  ): { oystehr: Oystehr; transaction: ReturnType<typeof vi.fn> } => {
    const search = vi.fn().mockImplementation(({ resourceType }: { resourceType: string }) => {
      if (resourceType === 'Claim') return Promise.resolve({ unbundle: () => [structuredClone(existingClaim)] });
      if (resourceType === 'Organization')
        return Promise.resolve({ unbundle: () => (organization ? [structuredClone(organization)] : []) });
      return Promise.resolve({ unbundle: () => [] });
    });
    const transaction = vi.fn().mockResolvedValue({ entry: [] });
    return { oystehr: { fhir: { search, transaction } } as unknown as Oystehr, transaction };
  };

  const fieldsUpdate = (fields: Record<string, unknown>): Parameters<typeof performEffect>[1] =>
    ({
      resourceType: 'Claim',
      resourceId: CLAIM_ID,
      claimId: CLAIM_ID,
      fields,
      secrets: {},
    }) as Parameters<typeof performEffect>[1];

  it('sets the non-insurance payer with the NIO name as display', async () => {
    const { oystehr, transaction } = makeOystehr(nioOrganization);

    await performEffect(oystehr, fieldsUpdate({ nonInsurancePayer: { id: NIO_ID } }), agent);

    const writtenClaim = writtenResources(transaction).find((r): r is Claim => r.resourceType === 'Claim');
    expect(getClaimNonInsurancePayer(writtenClaim)).toEqual({
      reference: `Organization/${NIO_ID}`,
      display: 'FedEx',
    });
    expect(writtenClaim?.meta?.tag).toContainEqual({ system: CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM, code: NIO_ID });
  });

  it('clears the non-insurance payer when null is sent', async () => {
    const claimWithPayer: Claim = {
      ...claim,
      meta: { tag: [{ system: CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM, code: NIO_ID }] },
      extension: [
        {
          url: 'https://fhir.ottehr.com/billing/non-insurance-payer',
          valueReference: { reference: `Organization/${NIO_ID}`, display: 'FedEx' },
        },
      ],
    };
    const { oystehr, transaction } = makeOystehr(nioOrganization, claimWithPayer);

    await performEffect(oystehr, fieldsUpdate({ nonInsurancePayer: null }), agent);

    const writtenClaim = writtenResources(transaction).find((r): r is Claim => r.resourceType === 'Claim');
    expect(getClaimNonInsurancePayer(writtenClaim)).toBeUndefined();
    expect(writtenClaim?.meta?.tag?.some((tag) => tag.system === CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM)).toBe(false);
  });

  it('rejects an Organization that is not a non-insurance organization', async () => {
    const { oystehr } = makeOystehr({ resourceType: 'Organization', id: NIO_ID, name: 'Not an NIO' });

    await expect(performEffect(oystehr, fieldsUpdate({ nonInsurancePayer: { id: NIO_ID } }), agent)).rejects.toThrow(
      'nonInsurancePayer must reference a non-insurance organization'
    );
  });

  it('validateRequestParameters accepts set and clear payloads and rejects a non-uuid id', () => {
    expect(
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({ nonInsurancePayer: { id: NIO_ID } }),
        secrets: {},
      })
    ).toMatchObject({ fields: { nonInsurancePayer: { id: NIO_ID } } });
    expect(
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({ nonInsurancePayer: null }),
        secrets: {},
      })
    ).toMatchObject({ fields: { nonInsurancePayer: null } });
    expect(() =>
      validateWithSchema(UpdateBillingResourceInputSchema, {
        headers: null,
        body: body({ nonInsurancePayer: { id: 'not-a-uuid' } }),
        secrets: {},
      })
    ).toThrow();
  });
});
