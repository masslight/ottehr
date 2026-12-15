import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, Resource } from 'fhir/r4b';
import { isResponseSizeExceededError } from 'utils/lib/fhir/responseSize';
import { SearchBillingClaimsInput, SearchBillingClaimsInputV2 } from 'utils/lib/types/data/billing/billing.schemas';
import { SearchBillingClaimsResponse } from 'utils/lib/types/data/billing/billing.types';
import { CLAIM_SEARCH_TOO_BROAD_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { searchClaimsByFilters } from '../claim-filters';
import {
  buildClaimFilterParams,
  CLAIM_LIST_PARAMS,
  enrichAndMapClaims,
  fetchClaimsPageByIds,
  hasInMemoryClaimFilter,
  scanMatchingClaims,
  sortScannedClaims,
} from '../claim-search';
import { ClaimSearchParam, createBillingClient } from '../shared';
import { SearchBillingClaimsParams, validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'search-billing-claims';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

async function performEffect(
  oystehr: Oystehr,
  params: SearchBillingClaimsParams
): Promise<SearchBillingClaimsResponse> {
  if ('filters' in params) return searchClaimsV2(oystehr, params);

  const filterParams = await buildClaimFilterParams({
    oystehr,
    params,
  });

  try {
    return await searchClaims({
      oystehr,
      params,
      filterParams,
    });
  } catch (error) {
    if (isResponseSizeExceededError(error)) {
      console.error('Claim search exceeded the FHIR response size limit:', error);
      throw CLAIM_SEARCH_TOO_BROAD_ERROR;
    }
    throw error;
  }
}

async function searchClaimsV2(
  oystehr: Oystehr,
  params: SearchBillingClaimsInputV2
): Promise<SearchBillingClaimsResponse> {
  const pageSize = params.pageSize ?? 25;
  const offset = params.offset ?? 0;
  const { claims, includedResources, total, incomplete } = await searchClaimsByFilters({
    oystehr,
    params,
    offset,
    count: pageSize,
  });
  return {
    claims: await enrichAndMapClaims({ oystehr, claims, includedResources }),
    total,
    offset,
    pageSize,
    incomplete,
  };
}

async function searchClaims({
  oystehr,
  params,
  filterParams,
}: {
  oystehr: Oystehr;
  params: SearchBillingClaimsInput;
  filterParams: ClaimSearchParam[];
}): Promise<SearchBillingClaimsResponse> {
  const pageSize = params.pageSize ?? 25;
  const offset = params.offset ?? 0;

  const filteringByPlanType = Boolean(params.planType?.length);

  let pageClaims: Claim[];
  let includedResources: Resource[];
  let total: number;
  let incomplete = false;

  // Neither a search text nor a service date, service line or plan type filter can be paginated by
  // the server: FHIR ANDs separate search parameters and only ORs within one, so searching several
  // fields at once means several searches whose union only exists here (_filter would express it as
  // one paginated search, but Oystehr discards _filter), and Claim has no search parameter for its
  // service date, its lines' CPT codes, modifiers or places of service, or its coverage's plan type.
  // Neither sort field (service date, billed) has one either. All of these
  // scan for matching ids, sort and page in memory, and hydrate only the page they settle on.
  if (params.searchText || hasInMemoryClaimFilter(params) || filteringByPlanType || params.sort) {
    const matched = await scanMatchingClaims({
      oystehr,
      params,
      filterParams,
      // A sort reads the dates or the total; the in-memory filters ask for the dates themselves.
      withServiceDate: params.sort?.field === 'serviceDate',
      withTotal: params.sort?.field === 'billed',
    });
    incomplete = matched.incomplete;
    // A search text's union comes back newest first whatever the requested order, so re-sort it.
    const matching = params.sort ? sortScannedClaims(matched.claims, params.sort) : matched.claims;
    total = matching.length;
    const page = await fetchClaimsPageByIds({
      oystehr,
      claimIds: matching.slice(offset, offset + pageSize).map((c) => c.id),
    });
    pageClaims = page.claims;
    includedResources = page.includedResources;
  } else {
    const bundle = await oystehr.fhir.search<Claim>({
      resourceType: 'Claim',
      params: [
        ...CLAIM_LIST_PARAMS,
        ...filterParams,
        { name: '_count', value: String(pageSize) },
        { name: '_offset', value: String(offset) },
        { name: '_total', value: 'accurate' },
      ],
    });
    total = bundle.total ?? 0;
    includedResources = (bundle.entry ?? []).map((e) => e.resource).filter(Boolean) as Resource[];
    pageClaims = includedResources.filter((r) => r.resourceType === 'Claim') as Claim[];
  }

  const items = await enrichAndMapClaims({
    oystehr,
    claims: pageClaims,
    includedResources,
  });

  return {
    claims: items,
    total,
    offset,
    pageSize,
    incomplete,
  };
}
