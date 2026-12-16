import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import {
  Claim,
  ClaimResponse,
  CodeableConcept,
  Coverage,
  Location,
  Organization,
  Patient,
  PaymentNotice,
  Practitioner,
  Resource,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getClaimNonInsurancePayer, getCoveragePlanType } from 'utils/lib/fhir/billing';
import { deduplicateUnbundledResources } from 'utils/lib/fhir/deduplicateUnbundledResources';
import { getAllFhirSearchPages, searchPageWithSizeRetry } from 'utils/lib/fhir/getAllFhirSearchPages';
import { isResponseSizeExceededError } from 'utils/lib/fhir/responseSize';
import { getPayerId, getPayerUrl, removePrefix } from 'utils/lib/helpers/helpers';
import { CODE_SYSTEM_CLAIM_TYPE, CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM } from 'utils/lib/helpers/rcm/constants';
import { CLAIM_SCAN_MATCH_LIMIT, CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { ClaimSort, ClaimSortField, SearchBillingClaimsInput } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingClaimItem } from 'utils/lib/types/data/billing/billing.types';
import {
  AR_STAGE,
  AR_STAGE_NONE,
  CLAIM_STATUS_TAG_SYSTEMS,
  getClaimStatusValues,
} from 'utils/lib/types/data/billing/claim-status';
import { CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { CLAIM_SEARCH_TOO_BROAD_ERROR, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { mapWithConcurrency, settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { isValidUUID } from 'utils/lib/validation/helper';
import {
  fetchClaimResponsesByClaimIds,
  fetchNioPaidByClaimId,
  fetchPatientPaymentsByClaimId,
  summarizeClaimPayments,
  sumPatientPaymentsByClaimId,
} from './claim-amounts';
import { COVERAGE_SUBSCRIBER_ELEMENTS, CoverageSubscriber, resolveCoverageSubscribers } from './coverage-subscribers';
import { resolvePayerIssuerFilter } from './custom-insurance-org.helpers';
import {
  CLAIM_PCN_IDENTIFIER_SYSTEM,
  ClaimSearchParam,
  determineRulesEngineForClaim,
  fhirName,
  findRef,
  getClaimRenderingProvider,
  getClaimService,
  getClaimStatus,
  getClaimType,
  patientSearchParam,
  resolvedPayerId,
  resolveLinkedPatientIds,
  resolvePayersByRef,
  resourceDisplayName,
  sortClaimInsurance,
  SOURCE_FRIENDLY_PATIENT_ID_SYSTEM,
  SOURCE_IDENTIFIER_SYSTEM,
} from './shared';
import { fetchWriteOffsByClaimIds, sumWriteOffs } from './write-offs';

export const CLAIM_LIST_INCLUDE_PARAMS: ClaimSearchParam[] = [
  {
    name: '_include',
    value: 'Claim:patient',
  },
  {
    name: '_include',
    value: 'Claim:facility',
  },
  {
    name: '_include',
    value: 'Claim:care-team',
  },
  {
    name: '_include',
    value: 'Claim:provider',
  },
];

// WARNING: this list must cover every field read from resources returned by the claim list search
// bundle. If you access a new field on any of these resource types downstream (including via
// mapClaimToItem's helpers or enrichAndMapClaims' follow-up fetches), you MUST add it here —
// otherwise the server strips it via _elements and it arrives as undefined.
export const CLAIM_LIST_ELEMENTS = [
  'Claim.id',
  'Claim.meta',
  'Claim.status',
  'Claim.type',
  // fetchPatientPaidByClaimId keys the patient payment total off the claim-encounter-id identifier.
  'Claim.identifier',
  'Claim.created',
  'Claim.billablePeriod',
  'Claim.total',
  'Claim.patient',
  'Claim.insurer',
  'Claim.facility',
  // Not mapped, but kept so the server can still resolve _include Claim:provider.
  'Claim.provider',
  'Claim.careTeam',
  'Claim.insurance',
  'Claim.item',
  'Patient.id',
  'Patient.name',
  'Patient.birthDate',
  'Location.id',
  'Location.name',
  'Practitioner.id',
  'Practitioner.name',
  'Organization.id',
  'Organization.name',
].join(',');

export const COVERAGE_LIST_ELEMENTS = 'id,subscriberId';

// The include + _elements pair every claim list read uses. Paired in one constant so a new list
// query cannot pick up the includes and forget to narrow the fields they drag in.
export const CLAIM_LIST_PARAMS: ClaimSearchParam[] = [
  ...CLAIM_LIST_INCLUDE_PARAMS,
  {
    name: '_elements',
    value: CLAIM_LIST_ELEMENTS,
  },
];

// The status systems a status filter value can match in.
export const STATUS_FILTER_TAG_SYSTEMS = [
  CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus,
  CLAIM_STATUS_TAG_SYSTEMS.insurancePaidStatus,
  CLAIM_STATUS_TAG_SYSTEMS.adjudicationStatus,
  CLAIM_STATUS_TAG_SYSTEMS.patientArStatus,
  CLAIM_STATUS_TAG_SYSTEMS.patientPaidStatus,
  CLAIM_STATUS_TAG_SYSTEMS.nonInsuranceArStatus,
  CLAIM_STATUS_TAG_SYSTEMS.nonInsurancePaidStatus,
];

export type ClaimFilterInput = Pick<
  SearchBillingClaimsInput,
  | 'type'
  | 'status'
  | 'arStage'
  | 'createdFrom'
  | 'createdTo'
  | 'updatedBefore'
  | 'patientId'
  | 'service'
  | 'payerId'
  | 'payerName'
  | 'nonInsurancePayerId'
  | 'tag'
  | 'tagMatch'
  | 'excludeTag'
>;

export async function buildClaimFilterParams({
  oystehr,
  params,
  sort = '-_lastUpdated',
}: {
  oystehr: Oystehr;
  params: ClaimFilterInput;
  sort?: string;
}): Promise<ClaimSearchParam[]> {
  const [insurerFilterResult, linkedPatientIdsResult] = await Promise.allSettled([
    (async (): Promise<string | undefined> => {
      if (params.payerId?.length) {
        // A business-id-shaped payerId ("OTR-...") names a custom insurance organization rather than an
        // RCM payer — see resolvePayerIssuerFilter.
        const issuers = await Promise.all(params.payerId.map((payerId) => resolvePayerIssuerFilter(oystehr, payerId)));
        return [...new Set(issuers)].join(',');
      }
      if (params.payerName) {
        const result = await oystehr.rcm.listPayers({
          name: params.payerName,
          limit: 50,
        });
        const payerIds = result.data.map((p) => getPayerId(p)).filter(Boolean) as string[];
        if (payerIds.length === 0) throw INVALID_INPUT_ERROR(`No payer matches the payer name "${params.payerName}"`);
        return payerIds.map((id) => getPayerUrl(id)).join(',');
      }
      return undefined;
    })(),
    Promise.all(
      (params.patientId ?? []).map((patientId) =>
        resolveLinkedPatientIds({
          oystehr,
          patientId,
        })
      )
    ),
  ]);
  const insurerFilter = settledValueOrThrow(insurerFilterResult);

  const filterParams: ClaimSearchParam[] = [
    {
      name: '_sort',
      value: sort,
    },
  ];

  // Values within one _tag param are ORed; separate _tag params AND together.
  const pushTagFilter = (system: string, codes: string[] | undefined): void => {
    if (!codes?.length) return;
    filterParams.push({
      name: '_tag',
      value: codes.map((code) => `${system}|${code}`).join(','),
    });
  };

  pushTagFilter(CODE_SYSTEM_CLAIM_TYPE, params.type);
  if (params.status?.length) {
    const statuses = params.status;
    filterParams.push({
      name: '_tag',
      value: STATUS_FILTER_TAG_SYSTEMS.flatMap((system) => statuses.map((status) => `${system}|${status}`)).join(','),
    });
  }
  if (params.arStage?.length) {
    const stages = params.arStage.filter((stage) => stage !== AR_STAGE_NONE);
    if (params.arStage.includes(AR_STAGE_NONE)) {
      // "no AR stage" = no stage tag at all, which can't be ORed with a stage tag. A claim carries at
      // most one stage, so "none or any of the chosen stages" is "none of the other stages"; :not
      // params AND together.
      Object.values(AR_STAGE)
        .filter((code) => !stages.includes(code))
        .forEach((code) =>
          filterParams.push({
            name: '_tag:not',
            value: `${CLAIM_STATUS_TAG_SYSTEMS.arStage}|${code}`,
          })
        );
    } else {
      pushTagFilter(CLAIM_STATUS_TAG_SYSTEMS.arStage, stages);
    }
  }
  if (params.createdFrom)
    filterParams.push({
      name: 'created',
      value: `ge${params.createdFrom}`,
    });
  if (params.createdTo)
    filterParams.push({
      name: 'created',
      value: `le${params.createdTo}`,
    });
  if (params.updatedBefore)
    filterParams.push({
      name: '_lastUpdated',
      value: `le${params.updatedBefore}`,
    });
  if (params.patientId?.length) {
    filterParams.push(patientSearchParam([...new Set(settledValueOrThrow(linkedPatientIdsResult).flat())]));
  }
  pushTagFilter(CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, params.service);
  if (insurerFilter)
    filterParams.push({
      name: 'insurer',
      value: insurerFilter,
    });
  if (params.tagMatch === 'all') {
    params.tag?.forEach((tag) => pushTagFilter(CLAIM_TAG_SYSTEM, [tag]));
  } else {
    pushTagFilter(CLAIM_TAG_SYSTEM, params.tag);
  }
  // One :not param per tag: separate params AND together, so a claim with any excluded tag drops out.
  params.excludeTag?.forEach((tag) =>
    filterParams.push({
      name: '_tag:not',
      value: `${CLAIM_TAG_SYSTEM}|${tag}`,
    })
  );
  pushTagFilter(CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM, params.nonInsurancePayerId);

  return filterParams;
}

export const getClaimServiceDate = (claim: Claim): string =>
  claim.billablePeriod?.start ??
  claim.item?.[0]?.servicedPeriod?.start ??
  claim.item?.[0]?.servicedDate ??
  claim.created ??
  '';

export const toServiceDay = (value?: string): string | null =>
  value ? DateTime.fromISO(value, { setZone: true }).toISODate() : null;

export const getClaimServiceDay = (claim: Claim): string => {
  const serviceDate = getClaimServiceDate(claim);
  return toServiceDay(serviceDate) ?? DateTime.fromISO(serviceDate).toFormat('yyyy-MM-dd');
};

export const claimMatchesServiceDateRange = (claim: Claim, from?: string, to?: string): boolean => {
  const day = toServiceDay(getClaimServiceDate(claim));
  if (!day) return false;
  const fromDay = toServiceDay(from);
  const toDay = toServiceDay(to);
  if (fromDay && day < fromDay) return false;
  if (toDay && day > toDay) return false;
  return true;
};

export type ClaimServiceLineFilterInput = Pick<SearchBillingClaimsInput, 'cptCode' | 'modifier' | 'placeOfService'>;

export const hasServiceLineFilter = (params: ClaimServiceLineFilterInput): boolean =>
  Boolean(params.cptCode?.length || params.modifier?.length || params.placeOfService?.length);

const normalizeCode = (code: string | undefined): string => (code ?? '').trim().toUpperCase();

const codesOf = (concept: CodeableConcept | undefined): string[] =>
  (concept?.coding ?? []).map((coding) => normalizeCode(coding.code)).filter(Boolean);

// Whether one of the claim's service lines matches every line filter given: one of its CPT codes, one
// of its modifiers and one of its places of service (an unset filter matches any line). Asking it of
// a single line keeps "99213 with modifier 25" from matching a claim whose 25 sits on another line.
export function claimMatchesServiceLineFilter(claim: Claim, params: ClaimServiceLineFilterInput): boolean {
  if (!hasServiceLineFilter(params)) return true;
  const wanted = (values: string[] | undefined): Set<string> | undefined =>
    values?.length ? new Set(values.map(normalizeCode)) : undefined;
  const cptCodes = wanted(params.cptCode);
  const modifiers = wanted(params.modifier);
  const placesOfService = wanted(params.placeOfService);
  const hasAny = (want: Set<string> | undefined, have: string[]): boolean =>
    !want || have.some((code) => want.has(code));

  return (claim.item ?? []).some(
    (line) =>
      hasAny(cptCodes, codesOf(line.productOrService)) &&
      hasAny(
        modifiers,
        (line.modifier ?? []).flatMap((modifier) => codesOf(modifier))
      ) &&
      hasAny(placesOfService, codesOf(line.locationCodeableConcept))
  );
}

// The claim filters no FHIR search parameter can apply, so they run over the scanned claims, which
// must carry the service date elements (claimScanElements with withServiceDate).
export type ClaimInMemoryFilterInput = ClaimServiceLineFilterInput &
  Pick<SearchBillingClaimsInput, 'serviceDateFrom' | 'serviceDateTo'>;

export const hasInMemoryClaimFilter = (params: ClaimInMemoryFilterInput): boolean =>
  Boolean(params.serviceDateFrom || params.serviceDateTo) || hasServiceLineFilter(params);

export const claimMatchesInMemoryFilters = (claim: Claim, params: ClaimInMemoryFilterInput): boolean =>
  (!(params.serviceDateFrom || params.serviceDateTo) ||
    claimMatchesServiceDateRange(claim, params.serviceDateFrom, params.serviceDateTo)) &&
  claimMatchesServiceLineFilter(claim, params);

export const CLAIM_SEARCH_TEXT_MATCH_LIMIT = 1000;
export const CLAIM_SEARCH_TEXT_CONCURRENCY = 4;

export const CLAIM_SERVICE_DATE_ELEMENTS = ['created', 'item', 'billablePeriod'];

export const claimScanElements = (
  withServiceDate: boolean,
  withTotal = false,
  withInsurance = false,
  // Further Claim elements an in-memory filter reads (see compileClaimFilters in ./claim-filters.ts).
  extraElements: string[] = []
): ClaimSearchParam => ({
  name: '_elements',
  value: [
    ...new Set([
      'id',
      'meta',
      ...(withServiceDate ? CLAIM_SERVICE_DATE_ELEMENTS : []),
      ...(withTotal ? ['total'] : []),
      ...(withInsurance ? ['insurance'] : []),
      ...extraElements,
    ]),
  ].join(','),
});

export function buildClaimSearchTextQueries({
  searchText,
  patientNameOnly,
}: {
  searchText: string;
  patientNameOnly?: boolean;
}): ClaimSearchParam[][] {
  const text = searchText.trim();
  if (!text) return [];

  const queries: ClaimSearchParam[][] = [
    [
      {
        name: 'patient.name',
        value: text,
      },
    ],
  ];

  if (!patientNameOnly) {
    queries.push(
      [
        {
          name: 'provider:Practitioner.name',
          value: text,
        },
      ],
      [
        {
          name: 'provider:Organization.name',
          value: text,
        },
      ],
      [
        {
          name: 'care-team:Practitioner.name',
          value: text,
        },
      ],
      [
        {
          name: 'care-team:Organization.name',
          value: text,
        },
      ],
      [
        {
          name: 'identifier',
          value: `${CLAIM_PCN_IDENTIFIER_SYSTEM}|${text}`,
        },
      ],
      [
        {
          name: 'patient.identifier',
          value: `${SOURCE_IDENTIFIER_SYSTEM}|${text}`,
        },
      ],
      [
        {
          name: 'patient.identifier',
          value: `${SOURCE_FRIENDLY_PATIENT_ID_SYSTEM}|${text}`,
        },
      ]
    );
  }

  if (isValidUUID(text)) {
    queries.push([
      {
        name: '_id',
        value: text,
      },
    ]);
  }

  return queries;
}

const claimLastUpdated = (claim: Claim): number => {
  const parsed = claim.meta?.lastUpdated ? Date.parse(claim.meta.lastUpdated) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};

// Merges claims several searches matched, each once, the most recently updated first.
export const unionClaimsNewestFirst = (claims: FhirResourceReturnValue<Claim>[]): FhirResourceReturnValue<Claim>[] =>
  deduplicateUnbundledResources(claims).sort((a, b) => claimLastUpdated(b) - claimLastUpdated(a));

export const CLAIM_SCAN_PAGE_SIZE = 1000;

/**
 * Resolve the claims one query matches, as ids and the few fields an in-memory filter needs — never
 * the full resource and never the includes, both of which belong to the page hydration. Pages until
 * the query is drained or `maxMatches` is reached, shrinking the page when the server refuses the
 * response size, and reports whether the server had more matches than it collected.
 */
export async function scanClaimIds({
  oystehr,
  params,
  maxMatches,
  withServiceDate,
  withTotal,
  withInsurance,
  extraElements,
  beforePage,
}: {
  oystehr: Oystehr;
  params: ClaimSearchParam[];
  maxMatches: number;
  withServiceDate: boolean;
  // Also read Claim.total, for sorting or summing by billed amount.
  withTotal?: boolean;
  // Also read Claim.insurance, for filtering by the primary coverage's plan type.
  withInsurance?: boolean;
  // Further Claim elements to read, for the in-memory filters.
  extraElements?: string[];
  // Runs before each page is requested; a caller with a time budget throws from it to stop the scan.
  beforePage?: () => void;
}): Promise<{ claims: FhirResourceReturnValue<Claim>[]; incomplete: boolean }> {
  const searchParams = {
    resourceType: 'Claim' as const,
    params: [...params, claimScanElements(withServiceDate, withTotal, withInsurance, extraElements)],
  };

  const claims: FhirResourceReturnValue<Claim>[] = [];
  const scanned = new Set<string>();
  let pageSize = CLAIM_SCAN_PAGE_SIZE;
  let serverTotal: number | undefined;

  while (scanned.size < maxMatches) {
    beforePage?.();
    const requested = Math.min(pageSize, maxMatches - scanned.size);
    const page = await searchPageWithSizeRetry<Claim>(oystehr, searchParams, {
      offset: claims.length,
      count: requested,
    });
    if (page.count < requested) pageSize = page.count;

    serverTotal = page.bundle.total ?? serverTotal;
    const matched = page.bundle
      .unbundle()
      .filter((claim): claim is FhirResourceReturnValue<Claim> => claim.resourceType === 'Claim' && !!claim.id);
    const newlyScanned = matched.filter((claim) => !scanned.has(claim.id));
    claims.push(...matched);
    matched.forEach((claim) => scanned.add(claim.id));

    if (matched.length === 0 || newlyScanned.length === 0) break;
    if (serverTotal === undefined) {
      if (matched.length < requested) break;
    } else if (scanned.size >= serverTotal) {
      break;
    }
  }

  return {
    claims: deduplicateUnbundledResources(claims),
    incomplete: serverTotal === undefined ? scanned.size >= maxMatches : serverTotal > scanned.size,
  };
}

export const describeClaimSearchClause = (clause: ClaimSearchParam[]): string =>
  clause
    .map(({ name, value }) => {
      const values = value.split(',').length;
      return values > 1 ? `${name}(${values} values)` : name;
    })
    .join('&');

export async function searchClaimsBySearchText({
  oystehr,
  searchText,
  filterParams,
  withServiceDateElements,
  withTotalElements,
  withInsuranceElements,
  extraElements,
  patientNameOnly,
}: {
  oystehr: Oystehr;
  searchText: string;
  filterParams: ClaimSearchParam[];
  withServiceDateElements: boolean;
  withTotalElements?: boolean;
  withInsuranceElements?: boolean;
  extraElements?: string[];
  patientNameOnly?: boolean;
}): Promise<{ claims: FhirResourceReturnValue<Claim>[]; incomplete: boolean }> {
  const clauses = buildClaimSearchTextQueries({ searchText, patientNameOnly });

  const claims: FhirResourceReturnValue<Claim>[] = [];
  const truncatedClauses: string[] = [];
  let failures = 0;
  let lastFailure: unknown;
  for (let start = 0; start < clauses.length; start += CLAIM_SEARCH_TEXT_CONCURRENCY) {
    const chunk = clauses.slice(start, start + CLAIM_SEARCH_TEXT_CONCURRENCY);
    const scans = await Promise.all(
      chunk.map(async (clause) => {
        try {
          return await scanClaimIds({
            oystehr,
            params: [...filterParams, ...clause],
            maxMatches: CLAIM_SEARCH_TEXT_MATCH_LIMIT,
            withServiceDate: withServiceDateElements,
            withTotal: withTotalElements,
            withInsurance: withInsuranceElements,
            extraElements,
          });
        } catch (error) {
          // One clause the server won't accept shouldn't empty the search, but it must be loud.
          console.error(`Claim search clause failed (${describeClaimSearchClause(clause)}):`, error);
          failures += 1;
          lastFailure = error;
          return undefined;
        }
      })
    );

    scans.forEach((scan, index) => {
      if (!scan) return;
      const clause = describeClaimSearchClause(chunk[index]);
      console.debug(`claim search clause matched ${scan.claims.length}: ${clause}`);
      if (scan.incomplete) truncatedClauses.push(clause);
      claims.push(...scan.claims);
    });
  }

  if (clauses.length > 0 && failures === clauses.length) throw lastFailure;

  if (truncatedClauses.length > 0) {
    console.warn(
      `Claim search hit the ${CLAIM_SEARCH_TEXT_MATCH_LIMIT} match limit, so results are partial for: ` +
        truncatedClauses.join(', ')
    );
  }

  return {
    claims: unionClaimsNewestFirst(claims),
    incomplete: truncatedClauses.length > 0 || failures > 0,
  };
}

const PLAN_TYPE_COVERAGE_CHUNK_SIZE = 100;
const PLAN_TYPE_COVERAGE_CONCURRENCY = 4;

const primaryCoverageId = (claim: Pick<Claim, 'insurance'>): string | undefined => {
  const ref = sortClaimInsurance(claim)[0]?.coverage?.reference;
  return ref ? removePrefix('Coverage/', ref) : undefined;
};

/**
 * Each claim's primary coverage, keyed by claim, read with `elements` (id is always read). Claim has
 * no search parameter that reaches its coverage, so this reads the coverages the claims point at
 * (which must carry Claim.insurance). A claim with no coverage (self-pay stub) is left out.
 */
export async function fetchPrimaryCoverages<T extends Pick<Claim, 'insurance'>>({
  oystehr,
  claims,
  elements,
}: {
  oystehr: Oystehr;
  claims: T[];
  elements: string[];
}): Promise<Map<T, Coverage>> {
  const coverageIds = [...new Set(claims.map(primaryCoverageId).filter((id): id is string => !!id))];
  if (coverageIds.length === 0) return new Map();

  const chunks: string[][] = [];
  for (let start = 0; start < coverageIds.length; start += PLAN_TYPE_COVERAGE_CHUNK_SIZE) {
    chunks.push(coverageIds.slice(start, start + PLAN_TYPE_COVERAGE_CHUNK_SIZE));
  }
  // Page through each chunk: _count is only the page size asked for, so a server returning a smaller
  // page would otherwise drop the rest.
  const coverages = (
    await mapWithConcurrency(chunks, PLAN_TYPE_COVERAGE_CONCURRENCY, (ids) =>
      getAllFhirSearchPages<Coverage>(
        {
          resourceType: 'Coverage',
          params: [
            { name: '_id', value: ids.join(',') },
            { name: '_elements', value: [...new Set(['id', ...elements])].join(',') },
          ],
        },
        oystehr,
        ids.length
      )
    )
  ).flat();

  const coverageById = new Map(coverages.filter((c) => !!c.id).map((coverage) => [coverage.id as string, coverage]));
  const byClaim = new Map<T, Coverage>();
  claims.forEach((claim) => {
    const id = primaryCoverageId(claim);
    const coverage = id ? coverageById.get(id) : undefined;
    if (coverage) byClaim.set(claim, coverage);
  });
  return byClaim;
}

// The Coverage elements getCoveragePlanType reads: the plan type lives in an extension or a
// Coverage.type coding, and an extension can't be searched, so both are read and decided here.
export const COVERAGE_PLAN_TYPE_ELEMENTS = ['type', 'extension'];

/**
 * The claims whose primary coverage has one of the plan types. A claim with no coverage (self-pay
 * stub) has no plan type.
 */
export async function filterClaimsByPrimaryPlanType<T extends Pick<Claim, 'insurance'>>({
  oystehr,
  claims,
  planTypes,
}: {
  oystehr: Oystehr;
  claims: T[];
  planTypes: string[];
}): Promise<T[]> {
  const wanted = new Set(planTypes);
  const coverageByClaim = await fetchPrimaryCoverages({ oystehr, claims, elements: COVERAGE_PLAN_TYPE_ELEMENTS });
  return claims.filter((claim) => {
    const coverage = coverageByClaim.get(claim);
    const planType = coverage ? getCoveragePlanType(coverage) : undefined;
    return !!planType && wanted.has(planType);
  });
}

/**
 * Every claim a claims list search matches, as the scan fields only (id, meta, plus dates and total
 * when asked for) — for when the matches can't be paged by the server: a search text, a service
 * date range or service line filter, a plan type, a sort with no search parameter, or a sum across all
 * matches. Bounded by the scan limits, so `incomplete` reports whether claims were left out.
 */
export async function scanMatchingClaims({
  oystehr,
  params,
  filterParams,
  withServiceDate,
  withTotal,
}: {
  oystehr: Oystehr;
  params: Pick<SearchBillingClaimsInput, 'searchText' | 'patientNameOnly' | 'planType'> & ClaimInMemoryFilterInput;
  filterParams: ClaimSearchParam[];
  withServiceDate?: boolean;
  withTotal?: boolean;
}): Promise<{ claims: FhirResourceReturnValue<Claim>[]; incomplete: boolean }> {
  const filteringInMemory = hasInMemoryClaimFilter(params);
  // The service date elements include Claim.item, which the service line filters read too.
  const withDates = Boolean(withServiceDate) || filteringInMemory;
  const filteringByPlanType = Boolean(params.planType?.length);
  const matched = params.searchText
    ? await searchClaimsBySearchText({
        oystehr,
        searchText: params.searchText,
        filterParams,
        withServiceDateElements: withDates,
        withTotalElements: withTotal,
        withInsuranceElements: filteringByPlanType,
        patientNameOnly: params.patientNameOnly,
      })
    : await scanClaimIds({
        oystehr,
        params: filterParams,
        maxMatches: CLAIM_SCAN_MATCH_LIMIT,
        withServiceDate: withDates,
        withTotal,
        withInsurance: filteringByPlanType,
      });
  let claims = filteringInMemory
    ? matched.claims.filter((c) => claimMatchesInMemoryFilters(c, params))
    : matched.claims;
  if (params.planType?.length) {
    claims = await filterClaimsByPrimaryPlanType({ oystehr, claims, planTypes: params.planType });
  }
  return {
    claims,
    incomplete: matched.incomplete,
  };
}

const timestamp = (value: string | undefined): number => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
};

const claimSortKey = (claim: Claim, field: ClaimSortField): number => {
  switch (field) {
    case 'billed':
      return claim.total?.value ?? 0;
    case 'serviceDate':
      return timestamp(getClaimServiceDate(claim));
  }
};

// Sorts scanned claims (which must carry the sorted field's elements). The sort is stable, so ties
// keep the order the scan returned them in.
export function sortScannedClaims<T extends Claim>(claims: T[], sort: ClaimSort): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...claims].sort((a, b) => {
    const left = claimSortKey(a, sort.field);
    const right = claimSortKey(b, sort.field);
    if (left === right) return 0;
    return left < right ? -sign : sign;
  });
}

export async function fetchClaimsPageByIds({
  oystehr,
  claimIds,
  extraElements = [],
}: {
  oystehr: Oystehr;
  claimIds: string[];
  // Claim fields a caller reads beyond what the claims list renders (CLAIM_LIST_ELEMENTS).
  extraElements?: string[];
}): Promise<{ claims: FhirResourceReturnValue<Claim>[]; includedResources: Resource[] }> {
  if (claimIds.length === 0) {
    return {
      claims: [],
      includedResources: [],
    };
  }

  const bundle = await oystehr.fhir.search<Claim>({
    resourceType: 'Claim',
    params: [
      {
        name: '_id',
        value: claimIds.join(','),
      },
      ...(extraElements.length > 0
        ? [
            ...CLAIM_LIST_INCLUDE_PARAMS,
            {
              name: '_elements',
              value: [CLAIM_LIST_ELEMENTS, ...extraElements].join(','),
            },
          ]
        : CLAIM_LIST_PARAMS),
      {
        name: '_count',
        value: String(claimIds.length),
      },
    ],
  });

  const includedResources = (bundle.entry ?? []).map((e) => e.resource).filter(Boolean) as Resource[];
  const claimsById = new Map(
    includedResources
      .filter((r): r is FhirResourceReturnValue<Claim> => r.resourceType === 'Claim' && !!r.id)
      .map((claim) => [claim.id, claim])
  );

  const claims = claimIds
    .map((id) => claimsById.get(id))
    .filter((claim): claim is FhirResourceReturnValue<Claim> => !!claim);
  console.debug(`fetchClaimsPageByIds: asked for ${claimIds.length} claim(s), hydrated ${claims.length}`);

  return {
    claims,
    includedResources,
  };
}

/**
 * Runs a read of a claims list page, or of what its rows show, refusing one too large for the FHIR
 * server as too broad a search. Resolving the filters stays outside it: fewer rows per page, which the
 * error suggests, can't shrink those reads.
 */
export async function refuseOversizedClaimRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isResponseSizeExceededError(error)) {
      console.error('Claim search exceeded the FHIR response size limit:', error);
      throw CLAIM_SEARCH_TOO_BROAD_ERROR;
    }
    throw error;
  }
}

export async function enrichAndMapClaims({
  oystehr,
  claims,
  includedResources,
}: {
  oystehr: Oystehr;
  claims: Claim[];
  includedResources: Resource[];
}): Promise<BillingClaimItem[]> {
  const lookups = await buildClaimLookups({
    oystehr,
    claims,
    includedResources,
    withSubscribers: true,
  });
  return claims.map((claim) => mapClaimToItem(claim, lookups));
}

export async function buildClaimLookups({
  oystehr,
  claims,
  includedResources,
  payersByRef,
  withSubscribers = false,
}: {
  oystehr: Oystehr;
  claims: Claim[];
  includedResources: Resource[];
  payersByRef?: Map<string, Organization>;
  // Whether to read the coverages' subscribers, which only the responsibleParty field needs.
  withSubscribers?: boolean;
}): Promise<ClaimLookups> {
  const patients = includedResources.filter((r): r is Patient => r.resourceType === 'Patient');
  const locations = includedResources.filter((r): r is Location => r.resourceType === 'Location');

  const providers = includedResources.filter(
    (r): r is Practitioner | Organization => r.resourceType === 'Practitioner' || r.resourceType === 'Organization'
  );

  const coverageIds = claims
    .map((c) => sortClaimInsurance(c)[0]?.coverage?.reference?.replace('Coverage/', ''))
    .filter(Boolean) as string[];

  const uniqueCoverageIds = [...new Set(coverageIds)];

  const readCoverages = async (): Promise<Pick<ClaimLookups, 'coverages' | 'subscriberByCoverage'>> => {
    if (uniqueCoverageIds.length === 0) return { coverages: [] };
    const coverages = await getAllFhirSearchPages<Coverage>(
      {
        resourceType: 'Coverage',
        params: [
          {
            name: '_id',
            value: uniqueCoverageIds.join(','),
          },
          {
            name: '_elements',
            value: [COVERAGE_LIST_ELEMENTS, ...(withSubscribers ? COVERAGE_SUBSCRIBER_ELEMENTS : [])].join(','),
          },
        ],
      },
      oystehr,
      uniqueCoverageIds.length
    );
    return {
      coverages,
      subscriberByCoverage: withSubscribers
        ? await resolveCoverageSubscribers(oystehr, coverages, patients)
        : undefined,
    };
  };

  const claimIds = claims.map((c) => c.id).filter(Boolean) as string[];
  const [
    { coverages, subscriberByCoverage },
    resolvedPayersByRef,
    claimResponsesByClaimId,
    patientPaymentsByClaimId,
    writeOffs,
    nioPaidByClaimId,
  ] = await Promise.all([
    readCoverages(),
    payersByRef ??
      resolvePayersByRef(
        oystehr,
        claims.map((c) => c.insurer?.reference)
      ),
    fetchClaimResponsesByClaimIds(oystehr, claimIds),
    fetchPatientPaymentsByClaimId({
      oystehr,
      claims,
    }),
    fetchWriteOffsByClaimIds(oystehr, claimIds),
    fetchNioPaidByClaimId(oystehr, claimIds),
  ]);

  return {
    patients,
    payersByRef: resolvedPayersByRef,
    locations,
    providers,
    coverages,
    subscriberByCoverage,
    claimResponsesByClaimId,
    patientPaidByClaimId: sumPatientPaymentsByClaimId(patientPaymentsByClaimId),
    patientPaymentsByClaimId,
    writeOffs,
    nioPaidByClaimId,
  };
}

export interface ClaimLookups {
  patients: Patient[];
  payersByRef: Map<string, Organization>;
  locations: Location[];
  providers: (Practitioner | Organization)[];
  coverages: Coverage[];
  // Set by buildClaimLookups when asked for (withSubscribers).
  subscriberByCoverage?: Map<Coverage, CoverageSubscriber>;
  claimResponsesByClaimId: Map<string, ClaimResponse[]>;
  patientPaidByClaimId: Map<string, number>;
  // The notices patientPaidByClaimId sums; set by buildClaimLookups.
  patientPaymentsByClaimId?: Map<string, PaymentNotice[]>;
  writeOffs: Map<string, PaymentNotice[]>;
  nioPaidByClaimId: Map<string, number>;
}

export function mapClaimToItem(claim: Claim, lookups: ClaimLookups): BillingClaimItem {
  const patient = findRef<Patient>(lookups.patients, claim.patient?.reference);
  const insurer = claim.insurer?.reference ? lookups.payersByRef.get(claim.insurer.reference) : undefined;
  const facility = findRef<Location>(lookups.locations, claim.facility?.reference);
  const sortedInsurance = sortClaimInsurance(claim);
  const coverage = findRef<Coverage>(lookups.coverages, sortedInsurance[0]?.coverage?.reference);
  const billed = claim.total?.value ?? 0;
  const renderingRef = getClaimRenderingProvider(claim)?.reference;
  const renderingProvider = findRef<Practitioner | Organization>(lookups.providers, renderingRef);
  const patientName = fhirName(patient);
  const serviceDate = getClaimServiceDay(claim);
  const patientPaid = lookups.patientPaidByClaimId.get(claim.id ?? '') ?? 0;
  const writeOffsTotal = sumWriteOffs(lookups.writeOffs.get(claim.id ?? '') ?? []);

  const payments = summarizeClaimPayments(
    lookups.claimResponsesByClaimId.get(claim.id ?? '') ?? [],
    billed,
    patientPaid,
    writeOffsTotal,
    lookups.nioPaidByClaimId.get(claim.id ?? '') ?? 0
  );

  return {
    id: claim.id ?? '',
    type: getClaimType(claim),
    status: getClaimStatus(claim),
    statuses: getClaimStatusValues(claim),
    rulesEngine: determineRulesEngineForClaim(claim),
    patientName,
    patientDob: patient?.birthDate ?? '',
    payerName: insurer?.name ?? '',
    nonInsurancePayerName: getClaimNonInsurancePayer(claim)?.display ?? '',
    payerId: resolvedPayerId(insurer) ?? '',
    memberId: coverage?.subscriberId ?? '',
    service: getClaimService(claim),
    serviceDate,
    facility: facility?.name ?? '',
    renderingProvider: resourceDisplayName(renderingProvider) ?? '',
    billed,
    allowed: payments.allowed,
    insurancePaid: payments.insurancePaid,
    patientResp: payments.patientResp,
    patientPaid: payments.patientPaid,
    writeOffsTotal: payments.writeOffsTotal,
    claimBalance: payments.balance,
    adjudicated: payments.adjudicated,
    // The primary coverage's subscriber, whom the Responsible Party filter matches.
    responsibleParty: (coverage && lookups.subscriberByCoverage?.get(coverage)?.displayName) ?? '',
    tags: (claim.meta?.tag ?? [])
      .filter((t) => t.system === CLAIM_TAG_SYSTEM)
      .map((t) => t.code ?? '')
      .filter(Boolean),
  };
}
