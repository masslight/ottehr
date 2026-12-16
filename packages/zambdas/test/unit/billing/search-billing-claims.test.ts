import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, Resource } from 'fhir/r4b';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { SearchBillingClaimsInput, SearchBillingClaimsRequest } from 'utils/lib/types/data/billing/billing.schemas';
import { SearchBillingClaimsResponse } from 'utils/lib/types/data/billing/billing.types';
import { APIErrorCode, CLAIM_SEARCH_TOO_BROAD_ERROR } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../../src/shared/types/common';

const mockOystehrClient = {
  fhir: {
    search: vi.fn(),
  },
  rcm: {
    listPayers: vi.fn(),
    getPayerByUrl: vi.fn(),
  },
};

vi.mock('../../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
}));

vi.mock('../../../src/shared/sentry', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

vi.mock('../../../src/billing/shared', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createBillingClient: vi.fn(() => mockOystehrClient),
  };
});

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const makeInput = (body: SearchBillingClaimsRequest | Record<string, unknown>): ZambdaInput => ({
  headers: null,
  body: JSON.stringify(body),
  secrets: {
    PROJECT_ID: 'test-project',
  },
});

type SearchParam = { name: string; value: string };

const bundleOf = (resources: Resource[], total = resources.length): any => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total,
  entry: resources.map((resource) => ({
    resource,
    search: {
      mode: resource.resourceType === 'Claim' ? 'match' : 'include',
    },
  })),
  unbundle: () => resources,
});

const responseTooLarge = (): Error =>
  new Oystehr.OystehrSdkError({
    code: 4130,
    message: 'An internal response size (7,340,032) exceeds the maximum allowed size (6,291,456).',
  });

const servicedClaim = (id: string, servicedDate: string): Claim =>
  ({
    resourceType: 'Claim',
    id,
    status: 'active',
    created: '2026-01-15',
    type: {
      coding: [],
    },
    insurance: [],
    total: {
      value: 100,
      currency: 'USD',
    },
    item: [
      {
        sequence: 1,
        servicedDate,
      },
    ],
    meta: {
      tag: [],
    },
  }) as unknown as Claim;

// The service date branch issues two shapes of Claim search: the id scan (no _include) and the page
// hydration (_id). Everything else is enrichment, which these tests leave empty.
const stubSearches = (scanClaims: Claim[], scanTotal = scanClaims.length): void => {
  mockOystehrClient.fhir.search.mockImplementation(async ({ resourceType, params }: any) => {
    const named = (name: string): string | undefined =>
      (params as SearchParam[] | undefined)?.find((param) => param.name === name)?.value;
    if (resourceType !== 'Claim') return bundleOf([]);
    if (named('_id')) {
      const ids = named('_id')!.split(',');
      return bundleOf(ids.map((id) => scanClaims.find((claim) => claim.id === id)).filter(Boolean) as Claim[]);
    }
    const offset = Number(named('_offset') ?? 0);
    const count = Number(named('_count') ?? scanClaims.length);
    return bundleOf(scanClaims.slice(offset, offset + count), scanTotal);
  });
};

const claimSearches = (): { params: SearchParam[] }[] =>
  mockOystehrClient.fhir.search.mock.calls
    .filter(([arg]) => arg.resourceType === 'Claim')
    .map(([arg]) => arg as { params: SearchParam[] });

const paramNamed = (params: SearchParam[], name: string): SearchParam | undefined =>
  params.find((param) => param.name === name);

const scanSearches = (): { params: SearchParam[] }[] =>
  claimSearches().filter(({ params }) => !paramNamed(params, '_id'));

const hydrationSearches = (): { params: SearchParam[] }[] =>
  claimSearches().filter(({ params }) => paramNamed(params, '_id'));

describe('search-billing-claims service date branch', () => {
  let handler!: ZambdaHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    ({ index: handler } = (await import('../../../src/billing/search-billing-claims/index')) as {
      index: ZambdaHandler;
    });
  });

  const search = async (input: SearchBillingClaimsInput): Promise<SearchBillingClaimsResponse> => {
    const result = await handler(makeInput(input));
    expect(result.statusCode).toBe(200);
    return JSON.parse(result.body) as SearchBillingClaimsResponse;
  };

  // Claim has no service-date search parameter, so the filter runs in memory. Dragging the four
  // includes and every claim field through that scan is what exceeded the response size limit.
  it('scans for ids without the includes, and hydrates only the page it settles on', async () => {
    stubSearches([servicedClaim('claim-1', '2026-01-10'), servicedClaim('claim-2', '2026-01-11')]);

    const response = await search({
      serviceDateFrom: '2026-01-01',
      serviceDateTo: '2026-01-31',
    });

    expect(response.claims.map((claim) => claim.id)).toEqual(['claim-1', 'claim-2']);
    expect(scanSearches()).toHaveLength(1);
    const [{ params }] = scanSearches();
    expect(paramNamed(params, '_include')).toBeUndefined();
    expect(paramNamed(params, '_elements')?.value).toBe('id,meta,created,item,billablePeriod');

    expect(hydrationSearches()).toHaveLength(1);
    expect(paramNamed(hydrationSearches()[0].params, '_id')?.value).toBe('claim-1,claim-2');
  });

  it('hydrates only the requested page of a larger match set', async () => {
    stubSearches([
      servicedClaim('claim-1', '2026-01-10'),
      servicedClaim('claim-2', '2026-01-11'),
      servicedClaim('claim-3', '2026-01-12'),
    ]);

    const response = await search({
      serviceDateFrom: '2026-01-01',
      serviceDateTo: '2026-01-31',
      offset: 1,
      pageSize: 1,
    });

    expect(response.total).toBe(3);
    expect(response.claims.map((claim) => claim.id)).toEqual(['claim-2']);
    expect(paramNamed(hydrationSearches()[0].params, '_id')?.value).toBe('claim-2');
  });

  it('drops claims whose service date falls outside the range', async () => {
    stubSearches([servicedClaim('in-range', '2026-01-10'), servicedClaim('out-of-range', '2026-03-10')]);

    const response = await search({
      serviceDateFrom: '2026-01-01',
      serviceDateTo: '2026-01-31',
    });

    expect(response.claims.map((claim) => claim.id)).toEqual(['in-range']);
    expect(response.total).toBe(1);
  });

  it('reports a complete result when the scan saw every match', async () => {
    stubSearches([servicedClaim('claim-1', '2026-01-10')]);

    const response = await search({
      serviceDateFrom: '2026-01-01',
      serviceDateTo: '2026-01-31',
    });

    expect(response.incomplete).toBe(false);
  });

  // Without a ceiling the scan holds every match in memory at once, so a wide range fills the lambda
  // rather than returning anything at all.
  it('flags the result incomplete when the server had more matches than the scan collected', async () => {
    stubSearches([servicedClaim('claim-1', '2026-01-10')], 50_000);

    const response = await search({
      serviceDateFrom: '2026-01-01',
      serviceDateTo: '2026-01-31',
    });

    expect(response.incomplete).toBe(true);
  });

  it('surfaces a scan the server will not serve as an actionable error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockOystehrClient.fhir.search.mockRejectedValue(responseTooLarge());

    await expect(
      handler(
        makeInput({
          serviceDateFrom: '2026-01-01',
          serviceDateTo: '2026-01-31',
        })
      )
    ).rejects.toMatchObject({
      code: APIErrorCode.CLAIM_SEARCH_TOO_BROAD,
    });
  });

  it('leaves a search with no service date on the server-paginated path', async () => {
    stubSearches([servicedClaim('claim-1', '2026-01-10')]);

    await search({
      pageSize: 25,
    });

    expect(claimSearches()).toHaveLength(1);
    const [{ params }] = claimSearches();
    expect(paramNamed(params, '_include')).toBeDefined();
    expect(paramNamed(params, '_offset')?.value).toBe('0');
    expect(paramNamed(params, '_count')?.value).toBe('25');
  });
});

const billedClaim = (id: string, billed: number, servicedDate = '2026-01-10'): Claim =>
  ({ ...servicedClaim(id, servicedDate), total: { value: billed, currency: 'USD' } }) as Claim;

describe('search-billing-claims sort', () => {
  let handler!: ZambdaHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    ({ index: handler } = (await import('../../../src/billing/search-billing-claims/index')) as {
      index: ZambdaHandler;
    });
  });

  const search = async (input: SearchBillingClaimsInput): Promise<SearchBillingClaimsResponse> => {
    const result = await handler(makeInput(input));
    expect(result.statusCode).toBe(200);
    return JSON.parse(result.body) as SearchBillingClaimsResponse;
  };

  it('keeps the newest-updated-first order when no sort is asked for', async () => {
    stubSearches([servicedClaim('claim-1', '2026-01-10')]);

    await search({ pageSize: 25 });

    expect(paramNamed(claimSearches()[0].params, '_sort')?.value).toBe('-_lastUpdated');
  });

  it('sorts by billed amount in memory, reading the totals in the scan', async () => {
    stubSearches([billedClaim('small', 50), billedClaim('large', 300), billedClaim('medium', 120)]);

    const response = await search({ sort: { field: 'billed', direction: 'desc' } });

    expect(paramNamed(scanSearches()[0].params, '_elements')?.value).toBe('id,meta,total');
    expect(response.claims.map((claim) => claim.id)).toEqual(['large', 'medium', 'small']);
    expect(response.total).toBe(3);
  });

  it('sorts by service date in memory before settling on the page', async () => {
    stubSearches([
      billedClaim('feb', 1, '2026-02-01'),
      billedClaim('jan', 1, '2026-01-01'),
      billedClaim('mar', 1, '2026-03-01'),
    ]);

    const response = await search({ sort: { field: 'serviceDate', direction: 'asc' }, offset: 1, pageSize: 1 });

    expect(paramNamed(scanSearches()[0].params, '_elements')?.value).toBe('id,meta,created,item,billablePeriod');
    expect(response.claims.map((claim) => claim.id)).toEqual(['feb']);
    expect(paramNamed(hydrationSearches()[0].params, '_id')?.value).toBe('feb');
  });
});

type ServiceLine = NonNullable<Claim['item']>[number];

const serviceLine = (cpt: string, modifiers: string[] = [], pos?: string): ServiceLine => ({
  sequence: 1,
  servicedDate: '2026-01-10',
  productOrService: { coding: [{ code: cpt }] },
  modifier: modifiers.map((code) => ({ coding: [{ code }] })),
  ...(pos ? { locationCodeableConcept: { coding: [{ code: pos }] } } : {}),
});

const claimWithLines = (id: string, ...lines: ServiceLine[]): Claim =>
  ({ ...servicedClaim(id, '2026-01-10'), item: lines }) as Claim;

describe('search-billing-claims service line filters', () => {
  let handler!: ZambdaHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    ({ index: handler } = (await import('../../../src/billing/search-billing-claims/index')) as {
      index: ZambdaHandler;
    });
  });

  const search = async (input: SearchBillingClaimsInput): Promise<SearchBillingClaimsResponse> => {
    const result = await handler(makeInput(input));
    expect(result.statusCode).toBe(200);
    return JSON.parse(result.body) as SearchBillingClaimsResponse;
  };

  // Claim has no search parameter for its lines, so a line filter sent down the server-paginated path
  // would be silently dropped and every claim returned.
  it.each<[string, SearchBillingClaimsInput]>([
    ['CPT code', { cptCode: ['99213'] }],
    ['modifier', { modifier: ['25'] }],
    ['place of service', { placeOfService: ['11'] }],
  ])('scans the service lines when filtering by %s alone', async (_, input) => {
    stubSearches([
      claimWithLines('match', serviceLine('99213', ['25'], '11')),
      claimWithLines('other', serviceLine('87880')),
    ]);

    const response = await search({ ...input, pageSize: 25 });

    expect(scanSearches()).toHaveLength(1);
    const [{ params }] = scanSearches();
    expect(paramNamed(params, '_include')).toBeUndefined();
    expect(paramNamed(params, '_elements')?.value).toBe('id,meta,created,item,billablePeriod');
    expect(response.claims.map((claim) => claim.id)).toEqual(['match']);
    expect(response.total).toBe(1);
  });

  it('filters before counting and paging, and hydrates only the page', async () => {
    stubSearches([
      claimWithLines('a', serviceLine('99213')),
      claimWithLines('skip-1', serviceLine('87880')),
      claimWithLines('b', serviceLine('87880'), serviceLine('99213')),
      claimWithLines('skip-2'),
      claimWithLines('c', serviceLine('99213')),
    ]);

    const response = await search({ cptCode: ['99213'], offset: 1, pageSize: 1 });

    expect(response.total).toBe(3);
    expect(response.claims.map((claim) => claim.id)).toEqual(['b']);
    expect(hydrationSearches()).toHaveLength(1);
    expect(paramNamed(hydrationSearches()[0].params, '_id')?.value).toBe('b');
  });

  it('needs one line to carry the CPT code and the modifier together', async () => {
    stubSearches([
      claimWithLines('same-line', serviceLine('99213', ['25'])),
      claimWithLines('split-lines', serviceLine('99213'), serviceLine('87880', ['25'])),
    ]);

    const response = await search({ cptCode: ['99213'], modifier: ['25'] });

    expect(response.claims.map((claim) => claim.id)).toEqual(['same-line']);
    expect(response.total).toBe(1);
  });
});

describe('search-billing-claims response size limit', () => {
  let handler!: ZambdaHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ({ index: handler } = (await import('../../../src/billing/search-billing-claims/index')) as {
      index: ZambdaHandler;
    });
  });

  it('asks the biller to narrow the search rather than surfacing the raw SDK error', async () => {
    mockOystehrClient.fhir.search.mockRejectedValue(responseTooLarge());

    await expect(
      handler(
        makeInput({
          pageSize: 100,
        })
      )
    ).rejects.toMatchObject({
      code: APIErrorCode.CLAIM_SEARCH_TOO_BROAD,
      message: CLAIM_SEARCH_TOO_BROAD_ERROR.message,
    });
    // Rows per page is the dial that always shrinks the response, so the message has to name it.
    expect(CLAIM_SEARCH_TOO_BROAD_ERROR.message).toContain('rows per page');
  });

  it('leaves an unrelated failure alone, so it is not misreported as too much data', async () => {
    mockOystehrClient.fhir.search.mockRejectedValue(new Error('401 unauthorized'));

    await expect(
      handler(
        makeInput({
          pageSize: 100,
        })
      )
    ).rejects.toThrow('401 unauthorized');
  });

  // Nothing about the payer directory shrinks with rows per page, so telling the biller to lower it
  // would send them round a loop that cannot end.
  it('does not blame the page size for a size failure resolving the payer filter', async () => {
    const error = responseTooLarge();
    mockOystehrClient.rcm.listPayers.mockRejectedValue(error);

    await expect(
      handler(
        makeInput({
          pageSize: 100,
          payerName: 'Aetna',
        })
      )
    ).rejects.toBe(error);
    expect(mockOystehrClient.fhir.search).not.toHaveBeenCalled();
  });

  it('does not blame the page size for a size failure resolving the patient filter', async () => {
    const error = responseTooLarge();
    mockOystehrClient.fhir.search.mockRejectedValue(error);

    await expect(
      handler(
        makeInput({
          pageSize: 100,
          patientId: ['8a1c4e2f-5b6d-4c3a-9e8f-1d2c3b4a5e6f'],
        })
      )
    ).rejects.toBe(error);
  });
});

describe('search-billing-claims V2 filters', () => {
  let handler!: ZambdaHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    ({ index: handler } = (await import('../../../src/billing/search-billing-claims/index')) as {
      index: ZambdaHandler;
    });
  });

  const search = async (input: SearchBillingClaimsRequest): Promise<SearchBillingClaimsResponse> => {
    const result = await handler(makeInput(input));
    expect(result.statusCode).toBe(200);
    return JSON.parse(result.body) as SearchBillingClaimsResponse;
  };

  it('pages a search the server can apply on its own', async () => {
    stubSearches([]);

    await search({ filters: [{ field: 'tag', op: 'noneOf', values: [{ label: 'on-hold' }] }], pageSize: 25 });

    // One search, with the list's includes and the server's paging; no scan, no hydration by id.
    expect(claimSearches()).toHaveLength(1);
    expect(hydrationSearches()).toHaveLength(0);
    const [{ params }] = claimSearches();
    expect(paramNamed(params, '_include')).toBeDefined();
    expect(params).toContainEqual({ name: '_tag:not', value: `${CLAIM_TAG_SYSTEM}|on-hold` });
  });

  it('scans, reading only what the in-memory conditions need, when a condition has no search parameter', async () => {
    stubSearches([billedClaim('big', 500), billedClaim('small', 50)]);

    const response = await search({ filters: [{ field: 'billed', op: 'gte', value: 100 }], pageSize: 25 });

    expect(paramNamed(scanSearches()[0].params, '_elements')?.value).toBe('id,meta,total');
    expect(response.claims.map((claim) => claim.id)).toEqual(['big']);
    expect(response.total).toBe(1);
  });

  it('asks the biller to narrow the search when what the rows show is too large to read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubSearches([billedClaim('a', 10)]);
    const searchStub = mockOystehrClient.fhir.search.getMockImplementation()!;
    mockOystehrClient.fhir.search.mockImplementation(async (arg: any) => {
      if (arg.resourceType === 'ClaimResponse') throw responseTooLarge();
      return searchStub(arg);
    });

    await expect(handler(makeInput({ filters: [], pageSize: 25 }))).rejects.toMatchObject({
      code: APIErrorCode.CLAIM_SEARCH_TOO_BROAD,
    });
    // The page itself was read: the failure is the enrichment's.
    expect(claimSearches()).toHaveLength(1);
  });

  it('does not blame the page size for a size failure resolving a filter', async () => {
    const error = responseTooLarge();
    mockOystehrClient.fhir.search.mockRejectedValue(error);

    await expect(
      handler(
        makeInput({
          filters: [
            { field: 'patient', op: 'anyOf', values: [{ id: '8a1c4e2f-5b6d-4c3a-9e8f-1d2c3b4a5e6f', label: 'Jones' }] },
          ],
        })
      )
    ).rejects.toBe(error);
  });

  it('refuses a condition the filter bar cannot offer, before searching', async () => {
    stubSearches([billedClaim('a', 10)]);

    await expect(
      handler(makeInput({ filters: [{ field: 'payer', op: 'allOf', values: [{ id: 'P1', label: 'Payer' }] }] }))
    ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT, message: expect.stringContaining('allOf') });
    await expect(
      handler(makeInput({ filters: [{ field: 'payer', op: 'anyOf', values: [{ label: 'Main St' }] }] }))
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('chosen from the list'),
    });
    expect(claimSearches()).toHaveLength(0);
  });

  it('refuses a V2 request that also carries V1 filters, before searching', async () => {
    stubSearches([billedClaim('a', 10)]);

    await expect(
      handler(makeInput({ filters: [{ field: 'billed', op: 'gte', value: 100 }], tag: ['urgent'] }))
    ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT, message: expect.stringContaining('tag') });
    expect(claimSearches()).toHaveLength(0);
  });
});
