import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, Resource } from 'fhir/r4b';
import { isResponseSizeExceededError } from 'utils/lib/fhir/responseSize';
import { SearchBillingClaimsResponse } from 'utils/lib/types/data/billing/billing.types';
import { CLAIM_SEARCH_TOO_BROAD_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import {
  compileClaimFilters,
  CompiledClaimFilters,
  hasInMemoryClaimFilters,
  scanMatchingClaims,
} from '../claim-filters';
import { CLAIM_LIST_PARAMS, enrichAndMapClaims, fetchClaimsPageByIds, sortScannedClaims } from '../claim-search';
import { createBillingClient } from '../shared';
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
  const compiled = await compileClaimFilters({
    oystehr,
    params,
  });

  try {
    return await searchClaims({
      oystehr,
      params,
      compiled,
    });
  } catch (error) {
    if (isResponseSizeExceededError(error)) {
      console.error('Claim search exceeded the FHIR response size limit:', error);
      throw CLAIM_SEARCH_TOO_BROAD_ERROR;
    }
    throw error;
  }
}

async function searchClaims({
  oystehr,
  params,
  compiled,
}: {
  oystehr: Oystehr;
  params: SearchBillingClaimsParams;
  compiled: CompiledClaimFilters;
}): Promise<SearchBillingClaimsResponse> {
  const pageSize = params.pageSize ?? 25;
  const offset = params.offset ?? 0;

  let pageClaims: Claim[];
  let includedResources: Resource[];
  let total: number;
  let incomplete = false;

  // A search text can't be paginated by the server: FHIR ANDs separate search parameters and only
  // ORs within one, so searching several fields at once means several searches whose union only
  // exists here (_filter would express it as one paginated search, but Oystehr discards _filter).
  // Neither can the in-memory filters (see compileClaimFilters) nor either sort field (service date,
  // billed), which have no search parameter. All of these scan for matching ids, sort and page in
  // memory, and hydrate only the page they settle on.
  if (params.searchText || hasInMemoryClaimFilters(compiled) || params.sort) {
    const matched = await scanMatchingClaims({
      oystehr,
      params,
      compiled,
      // A sort reads the dates or the total; the in-memory filters ask for their own elements.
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
        ...compiled.searchParams,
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
