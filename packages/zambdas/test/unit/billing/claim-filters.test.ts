import Oystehr from '@oystehr/sdk';
import { Claim, ClaimItem, ClaimResponse, FhirResource, PaymentNotice } from 'fhir/r4b';
import { FHIR_IDENTIFIER_NPI } from 'utils/lib/fhir/constants';
import { getPayerUrl } from 'utils/lib/helpers/helpers';
import {
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_NDC,
  CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
  EXTENSION_CLAIM_INSURANCE_TYPE,
} from 'utils/lib/helpers/rcm/constants';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import {
  CLAIM_COMPARISON_FILTER_FIELDS,
  CLAIM_DATE_FILTER_FIELDS,
  CLAIM_SELECTION_FILTER_FIELDS,
  CLAIM_SINGLE_VALUED_FILTER_FIELDS,
  claimFilterApplication,
  ClaimFilterCondition,
} from 'utils/lib/types/data/billing/claim-filters.schemas';
import { AR_STAGE, AR_STAGE_NONE, CLAIM_STATUS_TAG_SYSTEMS } from 'utils/lib/types/data/billing/claim-status';
import {
  ClaimsListFilters,
  claimsListFiltersToSearchInput,
  toClaimsListFiltersV2,
} from 'utils/lib/types/data/billing/claims-list-view.schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchClaimResponsesByClaimIds,
  fetchNioPaidByClaimId,
  fetchPatientPaidByClaimId,
} from '../../../src/billing/claim-amounts';
import {
  applyInMemoryClaimFilters,
  CLAIM_PAYMENT_FILTER_LIMIT,
  claimMatchesCompiledFilters,
  claimSearchBranches,
  compareNumber,
  compileClaimFilters,
  hasInMemoryClaimFilters,
  matchesSelection,
  scanMatchingClaims,
} from '../../../src/billing/claim-filters';
import { EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER, SOURCE_IDENTIFIER_SYSTEM } from '../../../src/billing/shared';
import { fetchWriteOffsByClaimIds } from '../../../src/billing/write-offs';

vi.mock('../../../src/billing/claim-amounts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/billing/claim-amounts')>()),
  fetchClaimResponsesByClaimIds: vi.fn(),
  fetchPatientPaidByClaimId: vi.fn(),
  fetchNioPaidByClaimId: vi.fn(),
}));
vi.mock('../../../src/billing/write-offs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/billing/write-offs')>()),
  fetchWriteOffsByClaimIds: vi.fn(),
}));

const noOystehr = {} as unknown as Oystehr;

const bundleOf = (resources: FhirResource[]): unknown => ({
  total: resources.length,
  entry: resources.map((resource) => ({ resource, search: { mode: 'match' } })),
  unbundle: () => resources,
});

const compile = (
  conditions: ClaimFilterCondition[],
  oystehr: Oystehr = noOystehr
): ReturnType<typeof compileClaimFilters> => compileClaimFilters({ oystehr, params: { filters: conditions } });

const paramsNamed = (params: { name: string; value: string }[], name: string): string[] =>
  params.filter((param) => param.name === name).map((param) => param.value);

const line = ({
  cpt = '99213',
  modifiers = [] as string[],
  pos,
  ndc,
  quantity,
  orderingProvider,
}: {
  cpt?: string;
  modifiers?: string[];
  pos?: string;
  ndc?: string;
  quantity?: number;
  orderingProvider?: string;
}): ClaimItem => ({
  sequence: 1,
  productOrService: { coding: [{ code: cpt }] },
  modifier: modifiers.map((code) => ({ coding: [{ code }] })),
  ...(pos ? { locationCodeableConcept: { coding: [{ code: pos }] } } : {}),
  ...(ndc
    ? {
        detail: [
          {
            sequence: 1,
            productOrService: { coding: [{ system: CODE_SYSTEM_NDC, code: ndc }] },
            quantity: { value: quantity, unit: 'UN' },
          },
        ],
      }
    : {}),
  ...(orderingProvider
    ? { extension: [{ url: EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER, valueReference: { reference: orderingProvider } }] }
    : {}),
});

const claim = (id: string, fields: Partial<Claim> = {}): Claim =>
  ({ resourceType: 'Claim', id, created: '2026-07-01', ...fields }) as Claim;

const value = (id: string): { id: string; label: string } => ({ id, label: id });
const typed = (label: string): { label: string } => ({ label });

describe('matchesSelection', () => {
  it('reads any of / all of / none of', () => {
    expect(matchesSelection(['a', 'b'], 'anyOf', ['b', 'c'])).toBe(true);
    expect(matchesSelection(['a', 'b'], 'anyOf', ['c'])).toBe(false);
    expect(matchesSelection(['a', 'b'], 'allOf', ['a', 'b'])).toBe(true);
    expect(matchesSelection(['a'], 'allOf', ['a', 'b'])).toBe(false);
    expect(matchesSelection(['a'], 'noneOf', ['b'])).toBe(true);
    expect(matchesSelection([], 'noneOf', ['b'])).toBe(true);
    expect(matchesSelection(['a', 'b'], 'noneOf', ['b'])).toBe(false);
  });
});

describe('compareNumber', () => {
  it('reads every comparison', () => {
    expect([1, 2, 3].map((n) => compareNumber(n, 'eq', 2))).toEqual([false, true, false]);
    expect([1, 2, 3].map((n) => compareNumber(n, 'ne', 2))).toEqual([true, false, true]);
    expect([1, 2, 3].map((n) => compareNumber(n, 'lt', 2))).toEqual([true, false, false]);
    expect([1, 2, 3].map((n) => compareNumber(n, 'lte', 2))).toEqual([true, true, false]);
    expect([1, 2, 3].map((n) => compareNumber(n, 'gt', 2))).toEqual([false, false, true]);
    expect([1, 2, 3].map((n) => compareNumber(n, 'gte', 2))).toEqual([false, true, true]);
  });
});

describe('compileClaimFilters: conditions the server applies', () => {
  it('pushes tag conditions down: one _tag for any, one per value for all, one :not per value for none', async () => {
    const { searchParams } = await compile([
      { field: 'tag', op: 'anyOf', values: [value('a'), typed('b')] },
      { field: 'tag', op: 'allOf', values: [value('c'), value('d')] },
      { field: 'tag', op: 'noneOf', values: [value('x'), value('y')] },
    ]);
    expect(paramsNamed(searchParams, '_tag')).toEqual([
      `${CLAIM_TAG_SYSTEM}|a,${CLAIM_TAG_SYSTEM}|b`,
      `${CLAIM_TAG_SYSTEM}|c`,
      `${CLAIM_TAG_SYSTEM}|d`,
    ]);
    expect(paramsNamed(searchParams, '_tag:not')).toEqual([`${CLAIM_TAG_SYSTEM}|x`, `${CLAIM_TAG_SYSTEM}|y`]);
  });

  it('keeps a claim type, status or service search server-paged', async () => {
    const compiled = await compile([
      { field: 'claimType', op: 'noneOf', values: [value('institutional')] },
      { field: 'status', op: 'allOf', values: [value('s1'), value('s2')] },
      { field: 'service', op: 'anyOf', values: [value('Urgent Care')] },
    ]);
    expect(hasInMemoryClaimFilters(compiled)).toBe(false);
    expect(paramsNamed(compiled.searchParams, '_tag:not')).toEqual([`${CODE_SYSTEM_CLAIM_TYPE}|institutional`]);
    // Each status must hold in one of the seven status systems.
    const statusParams = paramsNamed(compiled.searchParams, '_tag').filter((v) => v.includes('|s'));
    expect(statusParams).toHaveLength(2);
    expect(statusParams[0].split(',')).toHaveLength(7);
    expect(statusParams[0]).toContain(`${CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus}|s1`);
    expect(statusParams[1]).toContain(`${CLAIM_STATUS_TAG_SYSTEMS.patientPaidStatus}|s2`);
  });

  it('excludes AR stages, and reads excluding "no stage" as being in a stage not excluded', async () => {
    const system = CLAIM_STATUS_TAG_SYSTEMS.arStage;
    const { searchParams } = await compile([
      { field: 'arStage', op: 'noneOf', values: [value(AR_STAGE_NONE), value(AR_STAGE.patient)] },
    ]);
    expect(paramsNamed(searchParams, '_tag:not')).toEqual([`${system}|${AR_STAGE.patient}`]);
    expect(paramsNamed(searchParams, '_tag')).toEqual([
      `${system}|${AR_STAGE.insurancePayer},${system}|${AR_STAGE.nonInsurancePayer}`,
    ]);
  });

  it('matches nothing when every AR stage and "no stage" are excluded', async () => {
    const { searchParams } = await compile([
      { field: 'arStage', op: 'noneOf', values: [AR_STAGE_NONE, ...Object.values(AR_STAGE)].map(value) },
    ]);
    expect(paramsNamed(searchParams, '_tag')).toEqual([`${CLAIM_STATUS_TAG_SYSTEMS.arStage}|ottehr-no-claim-matches`]);
  });

  it('pushes payer "any of" down as one insurer param', async () => {
    const { searchParams } = await compile([{ field: 'payer', op: 'anyOf', values: [value('P1'), value('P2')] }]);
    expect(paramsNamed(searchParams, 'insurer')).toEqual([`${getPayerUrl('P1')},${getPayerUrl('P2')}`]);
  });

  it('turns created dates into created params', async () => {
    const { searchParams } = await compile([
      { field: 'createdDate', op: 'on', date: '2026-07-01' },
      { field: 'createdDate', op: 'before', date: '2026-08-01' },
      { field: 'createdDate', op: 'after', date: '2026-06-01' },
      { field: 'createdDate', op: 'between', from: '2026-01-01', to: '2026-12-31' },
    ]);
    expect(paramsNamed(searchParams, 'created')).toEqual([
      'eq2026-07-01',
      'lt2026-08-01',
      'gt2026-06-01',
      'ge2026-01-01',
      'le2026-12-31',
    ]);
  });

  it('compiles V1 flat filters to the same search as their V2 conditions', async () => {
    const v1 = await compileClaimFilters({
      oystehr: noOystehr,
      params: { tag: ['a', 'b'], tagMatch: 'all', excludeTag: ['x'], createdFrom: '2026-01-01' },
    });
    const v2 = await compile([
      { field: 'tag', op: 'allOf', values: [value('a'), value('b')] },
      { field: 'tag', op: 'noneOf', values: [value('x')] },
      { field: 'createdDate', op: 'between', from: '2026-01-01' },
    ]);
    expect(v1.searchParams).toEqual(v2.searchParams);
  });

  it('ignores V1-only filters in a V2 request', async () => {
    const { searchParams } = await compileClaimFilters({
      oystehr: noOystehr,
      params: { filters: [], updatedBefore: '2026-01-01' } as unknown as { filters: [] },
    });
    expect(searchParams).toEqual([{ name: '_sort', value: '-_lastUpdated' }]);
  });
});

describe('a kept V1 view turned V2', () => {
  it('searches exactly as it did', async () => {
    const oystehr = { fhir: { search: vi.fn().mockResolvedValue({ unbundle: () => [] }) } } as unknown as Oystehr;
    const v1: ClaimsListFilters = {
      arStage: [AR_STAGE_NONE, AR_STAGE.patient],
      status: ['submitted'],
      tag: ['a', 'b'],
      tagMatch: 'all',
      excludeTag: ['x'],
      type: ['professional'],
      planType: ['12'],
      service: ['Urgent Care'],
      cptCode: ['99213'],
      modifier: ['25'],
      createdFrom: '2026-01-01',
      createdTo: '2026-01-31',
      serviceDateFrom: '2026-01-01',
      payers: [{ id: 'org-1', name: 'Medicaid', payerId: 'MC' }],
      nonInsuranceOrgs: [{ id: '5b0261af-71c6-4f7e-9a51-e0d16a468980', name: 'FedEx' }],
      patients: [{ id: 'pt-1', name: 'Jones, Alex' }],
    };
    const before = await compileClaimFilters({ oystehr, params: claimsListFiltersToSearchInput(v1) });
    const after = await compileClaimFilters({
      oystehr,
      params: claimsListFiltersToSearchInput(toClaimsListFiltersV2(v1)),
    });

    // The same search params (in any order), the same scanned elements and the same in-memory stages.
    const sorted = (params: { name: string; value: string }[]): string[] =>
      params.map((param) => `${param.name}=${param.value}`).sort();
    expect(sorted(after.searchParams)).toEqual(sorted(before.searchParams));
    expect([...after.elements].sort()).toEqual([...before.elements].sort());
    expect(after.claimMatchers).toHaveLength(before.claimMatchers.length);
    const lookups = (compiled: typeof before): string[] =>
      compiled.lookups.map((filter) => `${filter.lookup}:${filter.need ?? ''}`);
    expect(lookups(after)).toEqual(lookups(before));
    expect(lookups(after)).toEqual(['primaryCoverage:planType']);
  });
});

describe('compileClaimFilters: provider and facility narrowing', () => {
  const npi = (value: string): { system: string; value: string }[] => [{ system: FHIR_IDENTIFIER_NPI, value }];
  // Answers the reads of the picked sources: id -> resource.
  const sourcesClient = (sources: FhirResource[]): { oystehr: Oystehr; search: ReturnType<typeof vi.fn> } => {
    const search = vi.fn(async ({ resourceType }: { resourceType: string }) =>
      bundleOf(sources.filter((source) => source.resourceType === resourceType))
    );
    return { oystehr: { fhir: { search } } as unknown as Oystehr, search };
  };
  const doc = (id: string, value?: string): FhirResource =>
    ({ resourceType: 'Practitioner', id, ...(value ? { identifier: npi(value) } : {}) }) as FhirResource;
  const org = (id: string, value: string): FhirResource =>
    ({ resourceType: 'Organization', id, identifier: npi(value) }) as FhirResource;

  it('narrows the search by the picked providers NPIs, and still checks the claims by source', async () => {
    const { oystehr, search } = sourcesClient([doc('doc-1', '111'), doc('doc-2', '222')]);
    const compiled = await compile(
      [{ field: 'billingProvider', op: 'anyOf', values: [value('doc-1'), value('Practitioner/doc-2')] }],
      oystehr
    );

    expect(paramsNamed(compiled.searchParams, 'provider:Practitioner.identifier')).toEqual([
      `${FHIR_IDENTIFIER_NPI}|111,${FHIR_IDENTIFIER_NPI}|222`,
    ]);
    expect(compiled.lookups.map((filter) => filter.lookup)).toEqual(['sourceIds']);
    expect(search.mock.calls[0][0].params).toContainEqual({ name: '_elements', value: 'id,identifier' });
  });

  it('searches the rendering provider through the care team and the facility through its Location', async () => {
    const location = { resourceType: 'Location', id: 'loc-1', identifier: npi('333') } as FhirResource;
    const { oystehr } = sourcesClient([doc('doc-1', '111'), location]);
    const { searchParams } = await compile(
      [
        { field: 'renderingProvider', op: 'anyOf', values: [value('doc-1')] },
        { field: 'facility', op: 'anyOf', values: [value('loc-1')] },
      ],
      oystehr
    );

    expect(paramsNamed(searchParams, 'care-team:Practitioner.identifier')).toEqual([`${FHIR_IDENTIFIER_NPI}|111`]);
    expect(paramsNamed(searchParams, 'facility:Location.identifier')).toEqual([`${FHIR_IDENTIFIER_NPI}|333`]);
  });

  it('splits providers picked as both Practitioners and Organizations into a search each', async () => {
    const { oystehr } = sourcesClient([doc('doc-1', '111'), org('org-1', '999')]);
    const compiled = await compile(
      [{ field: 'billingProvider', op: 'anyOf', values: [value('doc-1'), value('org-1')] }],
      oystehr
    );

    expect(paramsNamed(compiled.searchParams, 'provider:Practitioner.identifier')).toEqual([]);
    const branches = claimSearchBranches(compiled);
    expect(branches).toHaveLength(2);
    expect(branches.map((branch) => branch.find((p) => p.name.startsWith('provider:'))?.name)).toEqual([
      'provider:Practitioner.identifier',
      'provider:Organization.identifier',
    ]);
    // Both branches keep the sort.
    branches.forEach((branch) => expect(branch[0]).toEqual({ name: '_sort', value: '-_lastUpdated' }));
  });

  it("doesn't narrow when a picked source has no NPI, or when excluding", async () => {
    const { oystehr } = sourcesClient([doc('doc-1', '111'), doc('doc-2')]);
    const noNpi = await compile(
      [{ field: 'billingProvider', op: 'anyOf', values: [value('doc-1'), value('doc-2')] }],
      oystehr
    );
    const excluding = await compile([{ field: 'billingProvider', op: 'noneOf', values: [value('doc-1')] }], oystehr);

    [noNpi, excluding].forEach((compiled) => {
      expect(compiled.searchParams.some((p) => p.name.includes('.identifier'))).toBe(false);
      expect(compiled.searchAlternatives).toEqual([]);
      expect(compiled.lookups.map((filter) => filter.lookup)).toEqual(['sourceIds']);
    });
  });

  it('merges the claims each search finds, then keeps those whose copy came from a picked provider', async () => {
    const copy = (resourceType: string, id: string, sourceId: string): FhirResource =>
      ({
        resourceType,
        id,
        extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: `${resourceType}/${sourceId}` } }],
      }) as FhirResource;
    const billedBy = (id: string, reference: string): Claim => claim(id, { provider: { reference } });
    const search = vi.fn(
      async ({ resourceType, params }: { resourceType: string; params: { name: string; value: string }[] }) => {
        const elements = params.find((p) => p.name === '_elements')?.value;
        const has = (name: string): boolean => params.some((p) => p.name === name);
        if (resourceType === 'Claim') {
          if (has('provider:Practitioner.identifier'))
            return bundleOf([
              billedBy('by-doc', 'Practitioner/doc-copy'),
              billedBy('shared-npi', 'Practitioner/other-copy'),
            ]);
          if (has('provider:Organization.identifier')) return bundleOf([billedBy('by-org', 'Organization/org-copy')]);
          return bundleOf([]);
        }
        if (elements === 'id,identifier')
          return bundleOf(resourceType === 'Practitioner' ? [doc('doc-1', '111')] : [org('org-1', '999')]);
        // The copies the claims point at.
        return bundleOf(
          resourceType === 'Practitioner'
            ? [copy('Practitioner', 'doc-copy', 'doc-1'), copy('Practitioner', 'other-copy', 'doc-9')]
            : [copy('Organization', 'org-copy', 'org-1')]
        );
      }
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const { claims: kept, incomplete } = await scanMatchingClaims({
      oystehr,
      params: { filters: [{ field: 'billingProvider', op: 'anyOf', values: [value('doc-1'), value('org-1')] }] },
    });

    const claimScans = search.mock.calls.filter(([arg]) => arg.resourceType === 'Claim');
    expect(claimScans).toHaveLength(2);
    // shared-npi carries doc-1's NPI but its copy came from another provider, so the check drops it.
    expect(kept.map((c) => c.id).sort()).toEqual(['by-doc', 'by-org']);
    expect(incomplete).toBe(false);
  });
});

describe('claimFilterApplication agrees with the compiler', () => {
  const npiSource = (resourceType: string): FhirResource =>
    ({ resourceType, id: 'x', identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '111' }] }) as FhirResource;
  const search = vi.fn(async ({ resourceType }: { resourceType: string }) =>
    bundleOf(['Practitioner', 'Location'].includes(resourceType) ? [npiSource(resourceType)] : [])
  );
  const oystehr = { fhir: { search } } as unknown as Oystehr;
  const singleValued: ReadonlySet<string> = new Set(CLAIM_SINGLE_VALUED_FILTER_FIELDS);
  const conditions: ClaimFilterCondition[] = [
    ...CLAIM_SELECTION_FILTER_FIELDS.flatMap((field) =>
      (singleValued.has(field) ? (['anyOf', 'noneOf'] as const) : (['anyOf', 'allOf', 'noneOf'] as const)).map(
        (op) => ({ field, op, values: [value('x')] }) as ClaimFilterCondition
      )
    ),
    ...CLAIM_COMPARISON_FILTER_FIELDS.map((field) => ({ field, op: 'gte', value: 1 }) as ClaimFilterCondition),
    ...CLAIM_DATE_FILTER_FIELDS.flatMap((field) => [
      { field, op: 'on', date: '2026-01-01' } as ClaimFilterCondition,
      { field, op: 'between', from: '2026-01-01', to: '2026-01-31' } as ClaimFilterCondition,
    ]),
  ];

  it.each(conditions.map((condition) => [`${condition.field} ${condition.op}`, condition] as const))(
    '%s',
    async (_, condition) => {
      const compiled = await compileClaimFilters({ oystehr, params: { filters: [condition] } });
      const narrowedBy = compiled.searchParams.some((p) => p.name.endsWith('.identifier'));
      switch (claimFilterApplication(condition)) {
        case 'search':
          expect(hasInMemoryClaimFilters(compiled)).toBe(false);
          break;
        case 'narrowed':
          expect(hasInMemoryClaimFilters(compiled)).toBe(true);
          expect(narrowedBy).toBe(true);
          break;
        case 'memory':
          expect(hasInMemoryClaimFilters(compiled)).toBe(true);
          expect(narrowedBy).toBe(false);
          break;
      }
    }
  );
});

describe('compileClaimFilters: refused', () => {
  it.each(['payer', 'patient', 'arStage', 'claimType', 'service', 'facility', 'responsibleParty'] as const)(
    'refuses "includes all of" on single-valued %s, even past the schema',
    async (field) => {
      await expect(compile([{ field, op: 'allOf', values: [value('a'), value('b')] }])).rejects.toMatchObject({
        message: expect.stringContaining('includes all of'),
      });
    }
  );

  it.each([
    'payer',
    'nonInsuranceOrg',
    'billingProvider',
    'renderingProvider',
    'facility',
    'orderingProvider',
  ] as const)('refuses a typed %s name rather than ignoring it', async (field) => {
    await expect(compile([{ field, op: 'anyOf', values: [typed('Smith')] }])).rejects.toMatchObject({
      message: expect.stringContaining('must be chosen from the list, not typed ("Smith")'),
    });
  });

  it.each([{ from: 'not-a-date', to: '2026-01-31' }, { from: '2026-01-01', to: 'not-a-date' }, { from: 'not-a-date' }])(
    'refuses a service date range with an unreadable bound rather than dropping it: %o',
    async (range) => {
      await expect(compile([{ field: 'serviceDate', op: 'between', ...range }])).rejects.toMatchObject({
        message: '"not-a-date" is not a valid service date',
      });
    }
  );
});

describe('compileClaimFilters: patient', () => {
  const personSearch = (): Oystehr =>
    ({ fhir: { search: vi.fn().mockResolvedValue({ unbundle: () => [] }) } }) as unknown as Oystehr;

  it('searches typed patient names as patient.name, paged by the server', async () => {
    const compiled = await compile([{ field: 'patient', op: 'anyOf', values: [typed('Smith'), typed('Jones')] }]);
    expect(hasInMemoryClaimFilters(compiled)).toBe(false);
    expect(paramsNamed(compiled.searchParams, 'patient.name')).toEqual(['Smith,Jones']);
  });

  it('refuses typed names it cannot apply yet', async () => {
    await expect(
      compile([{ field: 'patient', op: 'noneOf', values: [typed('Smith')] }], personSearch())
    ).rejects.toMatchObject({ message: expect.stringContaining('Excluding patients by a typed name') });
    await expect(
      compile([{ field: 'patient', op: 'anyOf', values: [value('pt-1'), typed('Smith')] }], personSearch())
    ).rejects.toMatchObject({ message: expect.stringContaining('cannot mix') });
  });
});

describe('compileClaimFilters: conditions matched over the claim', () => {
  const matches = async (conditions: ClaimFilterCondition[], subject: Claim): Promise<boolean> =>
    claimMatchesCompiledFilters(subject, await compile(conditions));

  it('excludes payers and patients in memory, reading only the reference', async () => {
    const payerCompiled = await compile([{ field: 'payer', op: 'noneOf', values: [value('P1')] }]);
    expect(payerCompiled.elements).toEqual(['insurer']);
    expect(claimMatchesCompiledFilters(claim('a', { insurer: { reference: getPayerUrl('P1') } }), payerCompiled)).toBe(
      false
    );
    expect(claimMatchesCompiledFilters(claim('b', { insurer: { reference: getPayerUrl('P2') } }), payerCompiled)).toBe(
      true
    );
    expect(claimMatchesCompiledFilters(claim('self-pay'), payerCompiled)).toBe(true);

    const search = vi.fn().mockResolvedValue({
      unbundle: () => [{ resourceType: 'Person', link: [{ target: { reference: 'Patient/pt-copy' } }] }],
    });
    const patientCompiled = await compile([{ field: 'patient', op: 'noneOf', values: [value('pt-1')] }], {
      fhir: { search },
    } as unknown as Oystehr);
    // A record linked to the excluded patient is excluded with it.
    expect(
      claimMatchesCompiledFilters(claim('a', { patient: { reference: 'Patient/pt-copy' } }), patientCompiled)
    ).toBe(false);
    expect(claimMatchesCompiledFilters(claim('b', { patient: { reference: 'Patient/pt-2' } }), patientCompiled)).toBe(
      true
    );
  });

  it('matches diagnosis codes typed with or without the dot', async () => {
    const subject = claim('a', {
      diagnosis: [{ sequence: 1, diagnosisCodeableConcept: { coding: [{ code: 'J0390' }] } }],
    });
    expect(await matches([{ field: 'diagnosisCode', op: 'anyOf', values: [typed('j03.90')] }], subject)).toBe(true);
    expect(await matches([{ field: 'diagnosisCode', op: 'noneOf', values: [typed('J03.90')] }], subject)).toBe(false);
    expect(
      await matches([{ field: 'diagnosisCode', op: 'allOf', values: [typed('J0390'), typed('R509')] }], subject)
    ).toBe(false);
  });

  it('requires the picking line conditions to hold on one line, including the drug quantity', async () => {
    const subject = claim('a', {
      item: [line({ cpt: 'J1100', ndc: '00009004701', quantity: 2 }), line({ cpt: '99213', modifiers: ['25'] })],
    });
    expect(
      await matches(
        [
          { field: 'ndcCode', op: 'anyOf', values: [typed('00009-0047-01')] },
          { field: 'drugQuantity', op: 'gte', value: 2 },
        ],
        subject
      )
    ).toBe(true);
    expect(
      await matches(
        [
          { field: 'cptCode', op: 'anyOf', values: [typed('99213')] },
          { field: 'drugQuantity', op: 'gt', value: 0 },
        ],
        subject
      )
    ).toBe(false);
  });

  it('spreads "all of" over the lines and reads "none of" as no line having any', async () => {
    const subject = claim('a', {
      item: [line({ cpt: '99213', modifiers: ['25'] }), line({ cpt: '87880', modifiers: ['QW'] })],
    });
    expect(await matches([{ field: 'cptCode', op: 'allOf', values: [typed('99213'), typed('87880')] }], subject)).toBe(
      true
    );
    expect(await matches([{ field: 'modifier', op: 'noneOf', values: [typed('59')] }], subject)).toBe(true);
    expect(await matches([{ field: 'modifier', op: 'noneOf', values: [typed('qw')] }], subject)).toBe(false);
  });

  it('matches the ordering provider picked, never a manually entered one', async () => {
    const subject = claim('a', {
      item: [line({ orderingProvider: 'Practitioner/doc-1' }), line({ orderingProvider: '#ordering-provider-1' })],
    });
    expect(await matches([{ field: 'orderingProvider', op: 'anyOf', values: [value('doc-1')] }], subject)).toBe(true);
    expect(
      await matches([{ field: 'orderingProvider', op: 'anyOf', values: [value('Practitioner/doc-2')] }], subject)
    ).toBe(false);
  });

  it('compares the billed amount in cents', async () => {
    const subject = claim('a', { total: { value: 0.3, currency: 'USD' } });
    expect(await matches([{ field: 'billed', op: 'eq', value: 0.1 + 0.2 }], subject)).toBe(true);
    expect(await matches([{ field: 'billed', op: 'lt', value: 0.3 }], subject)).toBe(false);
  });

  it('matches service dates on, before and after a day', async () => {
    const subject = claim('a', { billablePeriod: { start: '2026-07-19T15:00:00-04:00' } });
    expect(await matches([{ field: 'serviceDate', op: 'on', date: '2026-07-19' }], subject)).toBe(true);
    expect(await matches([{ field: 'serviceDate', op: 'before', date: '2026-07-19' }], subject)).toBe(false);
    expect(await matches([{ field: 'serviceDate', op: 'before', date: '2026-07-20' }], subject)).toBe(true);
    expect(await matches([{ field: 'serviceDate', op: 'after', date: '2026-07-18' }], subject)).toBe(true);
    expect(await matches([{ field: 'serviceDate', op: 'between', from: '2026-07-20' }], subject)).toBe(false);
  });
});

describe('applyInMemoryClaimFilters', () => {
  beforeEach(() => {
    vi.mocked(fetchClaimResponsesByClaimIds).mockReset();
    vi.mocked(fetchPatientPaidByClaimId).mockReset();
    vi.mocked(fetchWriteOffsByClaimIds).mockReset();
    vi.mocked(fetchNioPaidByClaimId).mockReset();
  });

  it('matches a provider or facility through the working copy the claim points at', async () => {
    const copy = (resourceType: 'Practitioner' | 'Location', id: string, sourceId: string): FhirResource =>
      ({
        resourceType,
        id,
        extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: `${resourceType}/${sourceId}` } }],
      }) as FhirResource;
    const search = vi.fn(async ({ resourceType }: { resourceType: string }) =>
      bundleOf(
        resourceType === 'Practitioner'
          ? [copy('Practitioner', 'doc-copy-1', 'doc-1'), copy('Practitioner', 'doc-copy-2', 'doc-2')]
          : [copy('Location', 'loc-copy-1', 'loc-1')]
      )
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const rendering = (reference: string): Claim['careTeam'] => [
      {
        sequence: 1,
        provider: { reference },
        role: { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: '82' }] },
      },
    ];
    const claims = [
      claim('doc-1-at-loc-1', {
        careTeam: rendering('Practitioner/doc-copy-1'),
        facility: { reference: 'Location/loc-copy-1' },
      }),
      claim('doc-2', { careTeam: rendering('Practitioner/doc-copy-2') }),
    ];

    const compiled = await compile(
      [
        { field: 'renderingProvider', op: 'anyOf', values: [value('doc-1'), value('doc-2')] },
        { field: 'facility', op: 'noneOf', values: [value('Location/loc-1')] },
      ],
      oystehr
    );
    expect(compiled.elements.sort()).toEqual(['careTeam', 'facility']);
    // Compiling read the picked providers for their NPIs; count only the in-memory stage's reads.
    search.mockClear();
    const { claims: kept } = await applyInMemoryClaimFilters({ oystehr, claims, compiled });

    expect(kept.map((c) => c.id)).toEqual(['doc-2']);
    // One read per resource type, of just the copy's link to its source.
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[0][0]).toMatchObject({
      params: expect.arrayContaining([{ name: '_elements', value: 'id,extension' }]),
    });
  });

  it('excludes plan types, keeping claims without a coverage', async () => {
    const search = vi.fn().mockResolvedValue(
      bundleOf([
        {
          resourceType: 'Coverage',
          id: 'cov-hmo',
          extension: [{ url: EXTENSION_CLAIM_INSURANCE_TYPE, valueString: 'HM' }],
        },
        {
          resourceType: 'Coverage',
          id: 'cov-ppo',
          extension: [{ url: EXTENSION_CLAIM_INSURANCE_TYPE, valueString: '12' }],
        },
      ] as FhirResource[])
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const insured = (id: string, coverage: string): Claim =>
      claim(id, { insurance: [{ sequence: 1, focal: true, coverage: { reference: `Coverage/${coverage}` } }] });

    const compiled = await compile([{ field: 'insuranceType', op: 'noneOf', values: [value('HM')] }], oystehr);
    const { claims: kept } = await applyInMemoryClaimFilters({
      oystehr,
      claims: [insured('hmo', 'cov-hmo'), insured('ppo', 'cov-ppo'), claim('self-pay')],
      compiled,
    });

    expect(kept.map((c) => c.id)).toEqual(['ppo', 'self-pay']);
  });

  describe('responsible party', () => {
    const insured = (id: string, coverage: string): Claim =>
      claim(id, { insurance: [{ sequence: 1, focal: true, coverage: { reference: `Coverage/${coverage}` } }] });
    const coverages = [
      { resourceType: 'Coverage', id: 'cov-self', subscriber: { reference: 'Patient/pt-1' } },
      { resourceType: 'Coverage', id: 'cov-mom', subscriber: { reference: 'RelatedPerson/rp-1' } },
      {
        resourceType: 'Coverage',
        id: 'cov-contained',
        subscriber: { reference: '#sub' },
        contained: [{ resourceType: 'RelatedPerson', id: 'sub', name: [{ given: ['Kim'], family: 'Lee' }] }],
      },
    ] as FhirResource[];
    const people: Record<string, FhirResource[]> = {
      Patient: [{ resourceType: 'Patient', id: 'pt-1', name: [{ given: ['Alex'], family: 'Jones' }] }],
      RelatedPerson: [
        { resourceType: 'RelatedPerson', id: 'rp-1', name: [{ given: ['Maria', 'Ann'], family: 'Jones-Smith' }] },
      ],
    } as unknown as Record<string, FhirResource[]>;
    const claims = [
      insured('self', 'cov-self'),
      insured('mom', 'cov-mom'),
      insured('contained', 'cov-contained'),
      claim('self-pay'),
    ];
    const run = async (
      condition: ClaimFilterCondition
    ): Promise<{ ids: string[]; search: ReturnType<typeof vi.fn> }> => {
      const search = vi.fn(async ({ resourceType }: { resourceType: string }) =>
        bundleOf(resourceType === 'Coverage' ? coverages : people[resourceType] ?? [])
      );
      const oystehr = { fhir: { search } } as unknown as Oystehr;
      const compiled = await compile([condition], oystehr);
      const { claims: kept } = await applyInMemoryClaimFilters({ oystehr, claims, compiled });
      return { ids: kept.map((c) => c.id as string), search };
    };

    it("matches a typed name against the primary coverage's subscriber, word by word", async () => {
      expect((await run({ field: 'responsibleParty', op: 'anyOf', values: [typed('jon')] })).ids).toEqual([
        'self',
        'mom',
      ]);
      expect((await run({ field: 'responsibleParty', op: 'anyOf', values: [typed('Smith, Mar')] })).ids).toEqual([
        'mom',
      ]);
      expect((await run({ field: 'responsibleParty', op: 'anyOf', values: [typed('kim lee')] })).ids).toEqual([
        'contained',
      ]);
    });

    it('matches a picked subscriber by id, and keeps claims without one when excluding', async () => {
      expect(
        (await run({ field: 'responsibleParty', op: 'anyOf', values: [value('RelatedPerson/rp-1')] })).ids
      ).toEqual(['mom']);
      expect((await run({ field: 'responsibleParty', op: 'noneOf', values: [typed('jones')] })).ids).toEqual([
        'contained',
        'self-pay',
      ]);
    });

    it('reads the coverage once for plan type and subscriber, and the subscribers by name only', async () => {
      const search = vi.fn(async ({ resourceType }: { resourceType: string }) =>
        bundleOf(resourceType === 'Coverage' ? coverages : people[resourceType] ?? [])
      );
      const oystehr = { fhir: { search } } as unknown as Oystehr;
      const compiled = await compile(
        [
          { field: 'responsibleParty', op: 'anyOf', values: [typed('jones')] },
          { field: 'insuranceType', op: 'noneOf', values: [value('MC')] },
        ],
        oystehr
      );
      await applyInMemoryClaimFilters({ oystehr, claims, compiled });

      const calls = search.mock.calls.map(
        ([arg]) => arg as { resourceType: string; params: { name: string; value: string }[] }
      );
      const coverageReads = calls.filter((call) => call.resourceType === 'Coverage');
      expect(coverageReads).toHaveLength(1);
      expect(coverageReads[0].params).toContainEqual({
        name: '_elements',
        value: 'id,type,extension,subscriber,contained',
      });
      expect(
        calls
          .filter((call) => call.resourceType !== 'Coverage')
          .map((call) => call.resourceType)
          .sort()
      ).toEqual(['Patient', 'RelatedPerson']);
      expect(calls.find((call) => call.resourceType === 'Patient')?.params).toContainEqual({
        name: '_elements',
        value: 'id,name',
      });
    });
  });

  it('filters by payment amounts once the cheaper filters are done', async () => {
    const billed = (id: string, amount: number): Claim => claim(id, { total: { value: amount, currency: 'USD' } });
    vi.mocked(fetchClaimResponsesByClaimIds).mockResolvedValue(new Map<string, ClaimResponse[]>());
    vi.mocked(fetchPatientPaidByClaimId).mockResolvedValue(new Map([['paid-40', 40]]));
    vi.mocked(fetchWriteOffsByClaimIds).mockResolvedValue(new Map<string, PaymentNotice[]>());
    vi.mocked(fetchNioPaidByClaimId).mockResolvedValue(new Map());

    const compiled = await compile([
      { field: 'billed', op: 'gte', value: 100 },
      { field: 'claimBalance', op: 'lte', value: 60 },
    ]);
    const { claims: kept, incomplete } = await applyInMemoryClaimFilters({
      oystehr: noOystehr,
      claims: [billed('paid-40', 100), billed('unpaid', 100), billed('small', 10)],
      compiled,
    });

    expect(kept.map((c) => c.id)).toEqual(['paid-40']);
    expect(incomplete).toBe(false);
    // The billed filter ran first, so the small claim's payments were never read.
    expect(vi.mocked(fetchClaimResponsesByClaimIds).mock.calls[0][1]).toEqual(['paid-40', 'unpaid']);
  });

  it('never matches a patient responsibility no remit has reported yet', async () => {
    vi.mocked(fetchClaimResponsesByClaimIds).mockResolvedValue(new Map());
    vi.mocked(fetchPatientPaidByClaimId).mockResolvedValue(new Map());
    vi.mocked(fetchWriteOffsByClaimIds).mockResolvedValue(new Map());
    vi.mocked(fetchNioPaidByClaimId).mockResolvedValue(new Map());

    const compiled = await compile([{ field: 'patientResponsibility', op: 'gte', value: 0 }]);
    const { claims: kept } = await applyInMemoryClaimFilters({ oystehr: noOystehr, claims: [claim('a')], compiled });

    expect(kept).toEqual([]);
  });

  it('flags the result incomplete past the payment filter limit', async () => {
    vi.mocked(fetchClaimResponsesByClaimIds).mockResolvedValue(new Map());
    vi.mocked(fetchPatientPaidByClaimId).mockResolvedValue(new Map());
    vi.mocked(fetchWriteOffsByClaimIds).mockResolvedValue(new Map());
    vi.mocked(fetchNioPaidByClaimId).mockResolvedValue(new Map());
    const claims = Array.from({ length: CLAIM_PAYMENT_FILTER_LIMIT + 5 }, (_, i) => claim(`c-${i}`));

    const compiled = await compile([{ field: 'allowed', op: 'eq', value: 0 }]);
    const { claims: kept, incomplete } = await applyInMemoryClaimFilters({ oystehr: noOystehr, claims, compiled });

    expect(kept).toHaveLength(CLAIM_PAYMENT_FILTER_LIMIT);
    expect(incomplete).toBe(true);
  });
});
