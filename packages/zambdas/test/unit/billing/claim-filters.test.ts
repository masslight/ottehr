import Oystehr from '@oystehr/sdk';
import { Claim, ClaimItem, ClaimResponse, FhirResource, PaymentNotice, Practitioner } from 'fhir/r4b';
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
import { APIErrorCode } from 'utils/lib/types/errors';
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
  ClaimSearchPage,
  compareNumber,
  compileClaimFilters,
  hasInMemoryClaimFilters,
  matchesSelection,
  mergeClaimFilterPlans,
  scanMatchingClaims,
  walkClaims,
} from '../../../src/billing/claim-filters';
import { EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER } from '../../../src/billing/shared';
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
  orderingProvider?: { reference: string; display?: string };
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
    ? { extension: [{ url: EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER, valueReference: orderingProvider }] }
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
  it('escapes separators in a tag, so it stays one code, and leaves a backslash as it is', async () => {
    const tags = [value('A,B|C$D'), value('E\\F')];
    const escaped = [`${CLAIM_TAG_SYSTEM}|A\\,B\\|C\\$D`, `${CLAIM_TAG_SYSTEM}|E\\F`];
    const compiledFor = async (op: 'anyOf' | 'allOf' | 'noneOf'): ReturnType<typeof compile> =>
      compile([{ field: 'tag', op, values: tags }]);

    expect(paramsNamed((await compiledFor('anyOf')).searchParams, '_tag')).toEqual([escaped.join(',')]);
    expect(paramsNamed((await compiledFor('allOf')).searchParams, '_tag')).toEqual(escaped);
    expect(paramsNamed((await compiledFor('noneOf')).searchParams, '_tag:not')).toEqual(escaped);
  });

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

  it.each([
    { op: 'on', date: 'not-a-date' },
    { op: 'before', date: 'not-a-date' },
    { op: 'after', date: 'not-a-date' },
    { op: 'between', from: 'not-a-date', to: '2026-01-31' },
    { op: 'between', from: '2026-01-01', to: 'not-a-date' },
  ] as const)('refuses an unreadable created date: %o', async (condition) => {
    await expect(compile([{ field: 'createdDate', ...condition }])).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: '"not-a-date" is not a valid created date',
    });
  });

  // No such day, then forms luxon reads but the FHIR search doesn't take.
  it.each(['2026-02-30', '20260701', '2026-W27', '12:30', '2026-07-01T25:00:00Z', '2026-07-01,2026-07-02'])(
    'refuses %s as a created or last updated date, in V1 and V2',
    async (date) => {
      const created = { code: APIErrorCode.INVALID_INPUT, message: `"${date}" is not a valid created date` };
      await expect(compile([{ field: 'createdDate', op: 'on', date }])).rejects.toMatchObject(created);
      await expect(compileClaimFilters({ oystehr: noOystehr, params: { createdFrom: date } })).rejects.toMatchObject(
        created
      );
      await expect(compileClaimFilters({ oystehr: noOystehr, params: { updatedBefore: date } })).rejects.toMatchObject({
        code: APIErrorCode.INVALID_INPUT,
        message: `"${date}" is not a valid last updated date`,
      });
    }
  );

  it.each(['2026-07-01', '2026-07-01T23:30:00-05:00', '2026-07-01T23:30:00.123Z'])(
    'sends %s as given, as a created or last updated date',
    async (date) => {
      const { searchParams } = await compile([{ field: 'createdDate', op: 'after', date }]);
      expect(paramsNamed(searchParams, 'created')).toEqual([`gt${date}`]);

      const v1 = await compileClaimFilters({ oystehr: noOystehr, params: { updatedBefore: date } });
      expect(paramsNamed(v1.searchParams, '_lastUpdated')).toEqual([`le${date}`]);
    }
  );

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

describe('compileClaimFilters: provider and facility names', () => {
  const named = (label: string): { label: string } => ({ label });
  const rendering = (reference: string, sequence = 1, code = '82'): NonNullable<Claim['careTeam']>[number] => ({
    sequence,
    provider: { reference },
    role: { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code }] },
  });

  it('searches a billing provider by name, as a Practitioner and as an Organization, then checks the names', async () => {
    const compiled = await compile([
      { field: 'billingProvider', op: 'anyOf', values: [named('Smith'), named('Lee'), named('Ann Jones')] },
    ]);

    const branches = claimSearchBranches(compiled);
    expect(branches.map((branch) => branch.filter((p) => p.name.startsWith('provider:')))).toEqual([
      // A Practitioner's names in one param, the longest word of each: wider than the names.
      [{ name: 'provider:Practitioner.name:contains', value: 'smith,lee,jones' }],
      // An Organization's name whole.
      [{ name: 'provider:Organization.name', value: 'Smith,Lee,Ann Jones' }],
    ]);
    // Every branch keeps the sort.
    branches.forEach((branch) => expect(branch[0]).toEqual({ name: '_sort', value: '-_lastUpdated' }));
    // The wider search is narrowed to the names in memory.
    expect(compiled.lookups.map((filter) => filter.lookup)).toEqual(['referenceNames']);
  });

  it('checks a billing provider in memory even for one name: the search matches inside words', async () => {
    const oneWordNames = await compile([
      { field: 'billingProvider', op: 'anyOf', values: [named('Smith'), named('Lee')] },
    ]);
    const oneName = await compile([{ field: 'billingProvider', op: 'anyOf', values: [named('Ann Jones')] }]);

    expect(
      claimSearchBranches(oneWordNames).map((branch) => paramsNamed(branch, 'provider:Practitioner.name:contains'))
    ).toEqual([['smith,lee'], []]);
    expect(
      claimSearchBranches(oneName).map((branch) => paramsNamed(branch, 'provider:Practitioner.name:contains'))
    ).toEqual([['ann', 'jones'], []]);
    [oneWordNames, oneName].forEach((compiled) => {
      expect(compiled.lookups.map((filter) => filter.lookup)).toEqual(['referenceNames']);
    });
  });

  it.each(['billingProvider', 'renderingProvider'] as const)(
    'finds a %s by the later words of a name part, and no one whose name only contains them',
    async (field) => {
      const practitioners = [
        { resourceType: 'Practitioner', id: 'ann-marie', name: [{ family: 'Smith', given: ['Ann Marie'] }] },
        { resourceType: 'Practitioner', id: 'joanna', name: [{ family: 'Smith', given: ['Joanna Rosemarie'] }] },
        { resourceType: 'Practitioner', id: 'van-der-berg', name: [{ family: 'Van Der Berg', given: ['Pat'] }] },
      ] as Practitioner[];
      const claims = practitioners.map(({ id }) =>
        claim(`by-${id}`, {
          provider: { reference: `Practitioner/${id}` },
          careTeam: [rendering(`Practitioner/${id}`)],
        })
      );
      // Applies the Practitioner name params as the FHIR server does: each of them against every name
      // part, from its start or (:contains) anywhere in it, commas meaning "or".
      const search = vi.fn(
        async ({ resourceType, params }: { resourceType: string; params: { name: string; value: string }[] }) => {
          if (resourceType !== 'Claim') return bundleOf(practitioners);
          const nameParams = params.filter((p) => p.name.includes(':Practitioner.name'));
          if (nameParams.length === 0) return bundleOf([]);
          return bundleOf(
            claims.filter((_, index) => {
              const { family, given } = practitioners[index].name![0];
              const parts = [family!, ...given!].map((part) => part.toLowerCase());
              return nameParams.every((p) =>
                p.value
                  .split(',')
                  .some((value) =>
                    parts.some((part) => (p.name.endsWith(':contains') ? part.includes(value) : part.startsWith(value)))
                  )
              );
            })
          );
        }
      );
      const oystehr = { fhir: { search } } as unknown as Oystehr;
      const found = async (...labels: string[]): Promise<(string | undefined)[]> => {
        const { claims: kept } = await scanMatchingClaims({
          oystehr,
          params: { filters: [{ field, op: 'anyOf', values: labels.map(named) }] },
        });
        return kept.map((c) => c.id).sort();
      };

      expect(await found('Ann Marie Smith')).toEqual(['by-ann-marie']);
      expect(await found('marie')).toEqual(['by-ann-marie']);
      expect(await found('Pat Berg')).toEqual(['by-van-der-berg']);
      expect(await found('Ann Marie Smith', 'Van Der Berg, Pat')).toEqual(['by-ann-marie', 'by-van-der-berg']);
    }
  );

  it('searches once per resource type however many conditions a field has', async () => {
    const twenty = Array.from({ length: 20 }, (_, index) => ({
      field: 'billingProvider' as const,
      op: 'anyOf' as const,
      values: [named(`Name${index}`)],
    }));
    const compiled = await compile(twenty);

    const branches = claimSearchBranches(compiled);
    expect(branches).toHaveLength(2);
    // Each condition's params AND together within its type's search.
    expect(paramsNamed(branches[0], 'provider:Practitioner.name:contains')).toEqual(twenty.map((_, i) => `name${i}`));
    expect(paramsNamed(branches[0], 'provider:Organization.name')).toEqual([]);
    expect(paramsNamed(branches[1], 'provider:Organization.name')).toEqual(twenty.map((_, i) => `Name${i}`));
    expect(paramsNamed(branches[1], 'provider:Practitioner.name:contains')).toEqual([]);
  });

  it('searches at most once per combination of the fields’ resource types, whatever the names', async () => {
    const manyNames = Array.from({ length: 10 }, (_, index) => named(`First${index} Last${index}`));
    const conditions: ClaimFilterCondition[] = [
      ...Array.from({ length: 10 }, () => ({
        field: 'billingProvider' as const,
        op: 'anyOf' as const,
        values: manyNames,
      })),
      ...Array.from({ length: 10 }, () => ({
        field: 'renderingProvider' as const,
        op: 'anyOf' as const,
        values: manyNames,
      })),
      { field: 'facility', op: 'anyOf', values: [named('Midtown')] },
      { field: 'facility', op: 'anyOf', values: [named('Uptown')] },
    ];
    const compiled = await compile(conditions);

    // Billing provider (Practitioner or Organization) by rendering provider (the same two).
    expect(claimSearchBranches(compiled)).toHaveLength(4);
    // A facility is only a Location, so it's in every search.
    expect(paramsNamed(compiled.searchParams, 'facility:Location.name')).toEqual(['Midtown', 'Uptown']);
  });

  it('keeps only the claims a wider search found that have one of the names', async () => {
    const practitioner = (id: string, given: string, family: string): FhirResource =>
      ({ resourceType: 'Practitioner', id, name: [{ family, given: [given] }] }) as FhirResource;
    const search = vi.fn(async ({ resourceType, params }: { resourceType: string; params: { name: string }[] }) => {
      if (resourceType === 'Claim') {
        if (!params.some((p) => p.name === 'provider:Practitioner.name:contains')) return bundleOf([]);
        return bundleOf([
          claim('by-john-smith', { provider: { reference: 'Practitioner/john-smith' } }),
          claim('by-mary-smith', { provider: { reference: 'Practitioner/mary-smith' } }),
        ]);
      }
      return bundleOf([practitioner('john-smith', 'John', 'Smith'), practitioner('mary-smith', 'Mary', 'Smith')]);
    });
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const { claims: kept } = await scanMatchingClaims({
      oystehr,
      params: {
        filters: [{ field: 'billingProvider', op: 'anyOf', values: [named('John Smith'), named('Ann Jones')] }],
      },
    });

    expect(kept.map((c) => c.id)).toEqual(['by-john-smith']);
  });

  it('drops a resource type that one of a group’s plans has no search for', () => {
    const p = (name: string, value: string): { name: string; value: string } => ({ name, value });
    const partial = mergeClaimFilterPlans([
      { searchAlternatives: { group: 'g', byKey: { A: [p('a', '1')], B: [p('b', '1')] } } },
      { searchAlternatives: { group: 'g', byKey: { B: [p('b', '2')] } } },
    ]);
    // Only B is left, so it's in every search.
    expect(partial.searchAlternatives).toEqual([]);
    expect(partial.searchParams).toEqual([p('b', '1'), p('b', '2')]);

    const disjoint = mergeClaimFilterPlans([
      { searchAlternatives: { group: 'g', byKey: { A: [p('a', '1')] } } },
      { searchAlternatives: { group: 'g', byKey: { B: [p('b', '1')] } } },
    ]);
    // No claim can match both, so there is nothing to search.
    expect(claimSearchBranches(disjoint)).toEqual([]);
  });

  it('splits a typed person name into words, whatever the order or punctuation', async () => {
    const searched = async (label: string): Promise<string[][]> =>
      claimSearchBranches(await compile([{ field: 'billingProvider', op: 'anyOf', values: [named(label)] }]))
        .filter((branch) => branch.some((p) => p.name === 'provider:Practitioner.name:contains'))
        .map((branch) => paramsNamed(branch, 'provider:Practitioner.name:contains'));

    expect(await searched('Smith, John')).toEqual([['smith', 'john']]);
    expect(await searched('  John   Smith ')).toEqual([['john', 'smith']]);
  });

  it('searches a facility by its Location name', async () => {
    const compiled = await compile([{ field: 'facility', op: 'anyOf', values: [named('Midtown')] }]);

    expect(paramsNamed(compiled.searchParams, 'facility:Location.name')).toEqual(['Midtown']);
    expect(hasInMemoryClaimFilters(compiled)).toBe(false);
  });

  it('matches the label, ignoring an id, and escapes commas so a name stays one value', async () => {
    const { searchParams } = await compile([
      { field: 'facility', op: 'anyOf', values: [{ id: 'Location/loc-1', label: 'Smith, Jones & Co' }] },
    ]);

    expect(paramsNamed(searchParams, 'facility:Location.name')).toEqual(['Smith\\, Jones & Co']);
  });

  it('narrows the rendering provider by a care team name search, then checks the rendering member', async () => {
    const compiled = await compile([{ field: 'renderingProvider', op: 'anyOf', values: [named('Smith')] }]);

    expect(
      claimSearchBranches(compiled).map((branch) => branch.filter((p) => p.name.startsWith('care-team:')))
    ).toEqual([
      [{ name: 'care-team:Practitioner.name:contains', value: 'smith' }],
      [{ name: 'care-team:Organization.name', value: 'Smith' }],
    ]);
    expect(compiled.lookups.map((filter) => filter.lookup)).toEqual(['referenceNames']);
  });

  it('checks exclusions in memory, without name search params', async () => {
    const compiled = await compile([{ field: 'billingProvider', op: 'noneOf', values: [named('Smith')] }]);

    expect(compiled.searchParams.some((p) => p.name.endsWith('.name'))).toBe(false);
    expect(compiled.searchAlternatives).toEqual([]);
    expect(compiled.lookups.map((filter) => filter.lookup)).toEqual(['referenceNames']);
  });

  it("keeps claims whose rendering provider has the name, not those where it's another care team member", async () => {
    const practitioner = (id: string, family: string): FhirResource =>
      ({ resourceType: 'Practitioner', id, name: [{ family, given: ['Pat'] }] }) as FhirResource;
    const search = vi.fn(async ({ resourceType, params }: { resourceType: string; params: { name: string }[] }) => {
      if (resourceType === 'Claim') {
        if (!params.some((p) => p.name === 'care-team:Practitioner.name:contains')) return bundleOf([]);
        return bundleOf([
          claim('by-smith', { careTeam: [rendering('Practitioner/smith-copy')] }),
          claim('smith-refers', {
            careTeam: [rendering('Practitioner/lee-copy'), rendering('Practitioner/smith-copy', 3, 'DN')],
          }),
        ]);
      }
      return bundleOf([practitioner('smith-copy', 'Smith'), practitioner('lee-copy', 'Lee')]);
    });
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const { claims: kept, incomplete } = await scanMatchingClaims({
      oystehr,
      params: { filters: [{ field: 'renderingProvider', op: 'anyOf', values: [named('smi')] }] },
    });

    expect(kept.map((c) => c.id)).toEqual(['by-smith']);
    expect(incomplete).toBe(false);
  });
});

describe('walkClaims', () => {
  // A search over claims a..e that has to be scanned (a payer exclusion is checked in memory), with
  // the claims in `deleted` gone by the time a page reads them by id.
  const walk = async (deleted: string[], pageSize: number): Promise<ClaimSearchPage[]> => {
    const all = ['a', 'b', 'c', 'd', 'e'].map((id) => claim(id));
    const search = vi.fn(async ({ params }: { resourceType: string; params: { name: string; value: string }[] }) => {
      const ids = paramsNamed(params, '_id')[0]?.split(',');
      if (!ids) return bundleOf(all);
      return bundleOf(all.filter((c) => ids.includes(c.id as string) && !deleted.includes(c.id as string)));
    });
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const pages: ClaimSearchPage[] = [];
    for await (const page of walkClaims({
      oystehr,
      params: { filters: [{ field: 'payer', op: 'noneOf', values: [value('P1')] }] },
      pageSize,
    })) {
      pages.push(page);
    }
    return pages;
  };

  it('walks on past a page whose claims were all deleted since the scan', async () => {
    const pages = await walk(['c', 'd'], 2);

    expect(pages.map((page) => page.claims.map((c) => c.id))).toEqual([['a', 'b'], [], ['e']]);
    expect(pages.map((page) => page.consumed)).toEqual([2, 2, 1]);
    expect(pages.every((page) => page.total === 5 && !page.incomplete)).toBe(true);
  });

  it('reads no claim twice when some of a page were deleted', async () => {
    const pages = await walk(['b'], 2);

    expect(pages.map((page) => page.claims.map((c) => c.id))).toEqual([['a'], ['c', 'd'], ['e']]);
  });

  it('stops at the end of the matches', async () => {
    const pages = await walk([], 5);

    expect(pages.map((page) => page.claims.length)).toEqual([5]);
  });
});

describe('claimFilterApplication agrees with the compiler', () => {
  const search = vi.fn(async () => bundleOf([]));
  const oystehr = { fhir: { search } } as unknown as Oystehr;
  const singleValued: ReadonlySet<string> = new Set(CLAIM_SINGLE_VALUED_FILTER_FIELDS);
  const conditions: ClaimFilterCondition[] = [
    ...CLAIM_SELECTION_FILTER_FIELDS.flatMap((field) =>
      (singleValued.has(field) ? (['anyOf', 'noneOf'] as const) : (['anyOf', 'allOf', 'noneOf'] as const)).map(
        // An NDC needs digits to be one.
        (op) => ({ field, op, values: [value(field === 'ndcCode' ? '00009004701' : 'x')] }) as ClaimFilterCondition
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
      const narrowedBy = claimSearchBranches(compiled).some((branch) => branch.some((p) => p.name.endsWith('.name')));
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

  it.each(['payer', 'nonInsuranceOrg'] as const)('refuses a typed %s name rather than ignoring it', async (field) => {
    await expect(compile([{ field, op: 'anyOf', values: [typed('Smith')] }])).rejects.toMatchObject({
      message: expect.stringContaining('must be chosen from the list, not typed ("Smith")'),
    });
  });

  describe.each([
    { field: 'ndcCode', label: 'NDC Code', valid: '00009-0047-01', invalid: 'abc' },
    { field: 'diagnosisCode', label: 'Diagnosis Code', valid: 'J03.90', invalid: '.' },
  ] as const)('$field', ({ field, label, valid, invalid }) => {
    const refusal = { code: APIErrorCode.INVALID_INPUT, message: `"${invalid}" is not a valid ${label}` };

    it.each(['anyOf', 'allOf', 'noneOf'] as const)(
      'refuses a value with no code in it rather than dropping it: %s',
      async (op) => {
        await expect(compile([{ field, op, values: [{ label: invalid }] }])).rejects.toMatchObject(refusal);
        // Nor is it dropped from among values that do have one.
        await expect(compile([{ field, op, values: [{ label: valid }, { label: invalid }] }])).rejects.toMatchObject(
          refusal
        );
        await expect(compile([{ field, op, values: [{ label: valid }] }])).resolves.toBeDefined();
      }
    );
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

  it('matches the ordering provider by the name on the line, referenced or manually entered', async () => {
    const subject = claim('a', {
      item: [
        line({ cpt: '99213', orderingProvider: { reference: 'Practitioner/doc-1', display: 'Smith, Ann Marie' } }),
        line({ cpt: '87880', orderingProvider: { reference: '#ordering-provider-1', display: 'Lee, Bo' } }),
        line({ cpt: '99000' }),
      ],
    });
    const ordering = (op: 'anyOf' | 'allOf' | 'noneOf', ...labels: string[]): ClaimFilterCondition => ({
      field: 'orderingProvider',
      op,
      values: labels.map((label) => ({ label })),
    });

    // A name part, the whole name as written, or a manually entered provider; an id is ignored.
    expect(await matches([ordering('anyOf', 'mar')], subject)).toBe(true);
    expect(await matches([ordering('anyOf', 'Smith, Ann')], subject)).toBe(true);
    expect(await matches([ordering('anyOf', 'ann smith')], subject)).toBe(true);
    expect(await matches([ordering('anyOf', 'Ann Lee')], subject)).toBe(false);
    expect(await matches([ordering('anyOf', 'LEE')], subject)).toBe(true);
    expect(await matches([ordering('anyOf', 'Jones')], subject)).toBe(false);
    expect(
      await matches([{ field: 'orderingProvider', op: 'anyOf', values: [{ id: 'doc-1', label: 'Jones' }] }], subject)
    ).toBe(false);
    // "Any of" holds on the line the other line checks hold on.
    expect(
      await matches([ordering('anyOf', 'Lee'), { field: 'cptCode', op: 'anyOf', values: [typed('87880')] }], subject)
    ).toBe(true);
    expect(
      await matches([ordering('anyOf', 'Lee'), { field: 'cptCode', op: 'anyOf', values: [typed('99213')] }], subject)
    ).toBe(false);
    // "All of" may be spread over the lines; "none of" holds when no line has any.
    expect(await matches([ordering('allOf', 'Smith', 'Lee')], subject)).toBe(true);
    expect(await matches([ordering('allOf', 'Smith', 'Jones')], subject)).toBe(false);
    expect(await matches([ordering('noneOf', 'Jones')], subject)).toBe(true);
    expect(await matches([ordering('noneOf', 'Jones', 'lee')], subject)).toBe(false);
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

  it('matches a provider or facility by the name on the working copy the claim points at', async () => {
    const search = vi.fn(async ({ resourceType }: { resourceType: string; params: unknown[] }) =>
      bundleOf(
        (resourceType === 'Practitioner'
          ? [
              { resourceType, id: 'doc-copy-1', name: [{ family: 'Smith', given: ['Ann'] }] },
              { resourceType, id: 'doc-copy-2', name: [{ family: 'Jones', given: ['Bo'] }] },
            ]
          : [{ resourceType, id: 'loc-copy-1', name: 'Midtown Clinic' }]) as FhirResource[]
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
      claim('smith-at-midtown', {
        careTeam: rendering('Practitioner/doc-copy-1'),
        facility: { reference: 'Location/loc-copy-1' },
      }),
      claim('jones', { careTeam: rendering('Practitioner/doc-copy-2') }),
    ];

    const compiled = await compile(
      [
        { field: 'renderingProvider', op: 'anyOf', values: [{ label: 'ann' }, { label: 'JONES' }] },
        { field: 'facility', op: 'noneOf', values: [{ label: 'midtown' }] },
      ],
      oystehr
    );
    expect(compiled.elements.sort()).toEqual(['careTeam', 'facility']);
    const { claims: kept } = await applyInMemoryClaimFilters({ oystehr, claims, compiled });

    expect(kept.map((c) => c.id)).toEqual(['jones']);
    // One read per resource type, of just the copies' names.
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls.map(([arg]) => arg.params)).toEqual(
      expect.arrayContaining([
        expect.arrayContaining([{ name: '_elements', value: 'id,name' }]),
        expect.arrayContaining([{ name: '_elements', value: 'id,name,alias' }]),
      ])
    );
  });

  it("matches a person's name by every typed word, an organization's by its start", async () => {
    const search = vi.fn(async ({ resourceType }: { resourceType: string; params: unknown[] }) =>
      bundleOf(
        (resourceType === 'Practitioner'
          ? [{ resourceType, id: 'doc', name: [{ family: 'Smith', given: ['John', 'Paul'], prefix: ['Dr.'] }] }]
          : [{ resourceType, id: 'org', name: 'Midtown Clinic', alias: ['MTC'] }]) as FhirResource[]
      )
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const claims = [
      claim('by-doc', { provider: { reference: 'Practitioner/doc' } }),
      claim('by-org', { provider: { reference: 'Organization/org' } }),
    ];
    const excluded = async (label: string): Promise<string[]> => {
      const compiled = await compile([{ field: 'billingProvider', op: 'noneOf', values: [{ label }] }], oystehr);
      const { claims: kept } = await applyInMemoryClaimFilters({ oystehr, claims, compiled });
      return claims.filter((c) => !kept.includes(c)).map((c) => c.id as string);
    };

    expect(await excluded('Smith, John')).toEqual(['by-doc']);
    expect(await excluded('john smith')).toEqual(['by-doc']);
    expect(await excluded('Dr. Jo Pa Smi')).toEqual(['by-doc']);
    expect(await excluded('Smith Jane')).toEqual([]);
    expect(await excluded('Midtown Cl')).toEqual(['by-org']);
    expect(await excluded('mtc')).toEqual(['by-org']);
    expect(await excluded('Clinic')).toEqual([]);
  });

  it('matches every word of a name part that holds several, whether excluding or including', async () => {
    // As create-billing-provider stores them: the first name typed as one given name.
    const search = vi.fn(async ({ resourceType }: { resourceType: string; params: unknown[] }) =>
      bundleOf(
        resourceType === 'Practitioner'
          ? ([
              { resourceType, id: 'ann-marie', name: [{ family: 'Smith', given: ['Ann Marie'] }] },
              { resourceType, id: 'van-der-berg', name: [{ family: 'Van Der Berg', given: ['Pat'] }] },
            ] as FhirResource[])
          : []
      )
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;
    const careTeam = (reference: string): Claim['careTeam'] => [
      {
        sequence: 1,
        provider: { reference },
        role: { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: '82' }] },
      },
    ];
    const claims = [
      claim('by-ann-marie', {
        provider: { reference: 'Practitioner/ann-marie' },
        careTeam: careTeam('Practitioner/ann-marie'),
      }),
      claim('by-van-der-berg', {
        provider: { reference: 'Practitioner/van-der-berg' },
        careTeam: careTeam('Practitioner/van-der-berg'),
      }),
    ];
    const kept = async (condition: ClaimFilterCondition): Promise<string[]> => {
      const compiled = await compile([condition], oystehr);
      const { claims: matched } = await applyInMemoryClaimFilters({ oystehr, claims, compiled });
      return matched.map((c) => c.id as string);
    };

    expect(await kept({ field: 'billingProvider', op: 'noneOf', values: [typed('Smith, Ann Marie')] })).toEqual([
      'by-van-der-berg',
    ]);
    expect(await kept({ field: 'billingProvider', op: 'noneOf', values: [typed('marie')] })).toEqual([
      'by-van-der-berg',
    ]);
    expect(await kept({ field: 'billingProvider', op: 'noneOf', values: [typed('Pat Berg')] })).toEqual([
      'by-ann-marie',
    ]);
    expect(await kept({ field: 'renderingProvider', op: 'anyOf', values: [typed('Ann Marie Smith')] })).toEqual([
      'by-ann-marie',
    ]);
    expect(await kept({ field: 'renderingProvider', op: 'anyOf', values: [typed('der berg')] })).toEqual([
      'by-van-der-berg',
    ]);
    // Every typed word still has to match: no part of either name starts with "jones".
    expect(await kept({ field: 'renderingProvider', op: 'anyOf', values: [typed('Marie Jones')] })).toEqual([]);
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

    it('matches a picked subscriber by name, as each claim holds its own copy under another id', async () => {
      const picked = { id: 'RelatedPerson/rp-original', label: 'Maria Jones-Smith' };
      expect((await run({ field: 'responsibleParty', op: 'anyOf', values: [picked] })).ids).toEqual(['mom']);
      expect((await run({ field: 'responsibleParty', op: 'noneOf', values: [picked] })).ids).toEqual([
        'self',
        'contained',
        'self-pay',
      ]);
    });

    it('keeps claims without a subscriber when excluding', async () => {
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
