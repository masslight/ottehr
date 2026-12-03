import Oystehr, { SearchParam } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, ClaimResponse, Organization, PaymentReconciliation } from 'fhir/r4b';
import { chunkThings } from 'utils/lib/fhir/chat';
import { getPayerId, getPayerUrl } from 'utils/lib/helpers/helpers';
import { ERA_TAG_SYSTEM, ERA_VOID_STATUS } from 'utils/lib/types/data/billing/billing.constants';
import { EraListItem } from 'utils/lib/types/data/billing/billing.types';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { fetchAllPages } from '../../shared/fhir';
import { wrapHandler } from '../../shared/sentry';
import { settledValueOrThrow } from '../../shared/settled';
import { ZambdaInput } from '../../shared/types/common';
import { countEraClaims, fetchClaimEraLinks, fetchClaimResponsesByPaymentReconciliations } from '../claim-amounts';
import { resolvePayerIssuerFilter } from '../custom-insurance-org.helpers';
import { resolveEraPayee } from '../era-remits';
import {
  CLAIM_PCN_IDENTIFIER_SYSTEM,
  createBillingClient,
  CURRENT_STATUS_TAG_SYSTEM,
  eraCheckNumberMatches,
  getEraCheckNumber,
  getEraSource,
  getEraTagNames,
  resolvePayersByRef,
} from '../shared';
import { SearchErasParams, validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'search-billing-eras';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

export async function performEffect(
  oystehr: Oystehr,
  params: SearchErasParams
): Promise<{ eras: EraListItem[]; total: number; offset: number; pageSize: number }> {
  const pageSize = params.pageSize ?? 25;
  const offset = params.offset ?? 0;
  const hasClaimFilters = params.claimStatus || params.dosFrom || params.dosTo || params.patientId || params.searchText;

  const [payerIssuerFilterResult, claimFilterPrIdsResult] = await Promise.allSettled([
    // Resolve the payer filter to Oystehr payer list URLs; null when no payer matches the name
    (async (): Promise<string | null | undefined> => {
      if (params.payerId) {
        // A business-id-shaped payerId ("OTR-...") names a custom insurance organization rather than an
        // RCM payer (see resolvePayerIssuerFilter). Only remits keyed in by hand can come from one.
        return resolvePayerIssuerFilter(oystehr, params.payerId);
      }
      if (params.payerName) {
        const result = await oystehr.rcm.listPayers({ name: params.payerName, limit: 50 });
        const payerIds = result.data.map((p) => getPayerId(p)).filter(Boolean) as string[];
        if (payerIds.length === 0) return null;
        return payerIds.map((id) => getPayerUrl(id)).join(',');
      }
      return undefined;
    })(),
    hasClaimFilters
      ? findMatchingClaimIds(oystehr, params).then((claimIds) =>
          claimIds.size === 0 ? new Set<string>() : findEraPaymentReconciliationIds(oystehr, claimIds)
        )
      : undefined,
  ]);
  const payerIssuerFilter = settledValueOrThrow(payerIssuerFilterResult);
  if (payerIssuerFilter === null) return { eras: [], total: 0, offset, pageSize };

  // ERA-level FHIR search, without the paging the server can only apply to the filters it runs
  const filterParams: SearchParam[] = [
    { name: params.status === 'voided' ? 'status' : 'status:not', value: ERA_VOID_STATUS },
  ];
  if (params.eraDateFrom) filterParams.push({ name: 'created', value: `ge${params.eraDateFrom}` });
  if (params.eraDateTo) filterParams.push({ name: 'created', value: `le${params.eraDateTo}` });
  if (payerIssuerFilter) filterParams.push({ name: 'payment-issuer', value: payerIssuerFilter });
  filterParams.push(...eraTagFilterParams(params));

  const claimFilterPrIds = settledValueOrThrow(claimFilterPrIdsResult);
  if (claimFilterPrIds) {
    if (claimFilterPrIds.size === 0) return { eras: [], total: 0, offset, pageSize };

    filterParams.push({
      name: '_id',
      value: [...claimFilterPrIds].join(','),
    });
  }

  if (params.matchingStatus === 'anyUnmatched') {
    // unmatched remits point at their contained claim, '#request' (what Oystehr's converters and
    // manual entry both write) rather than a Claim/{id}
    filterParams.push({
      name: '_has:Provenance:target:target:ClaimResponse.request',
      value: '#request',
    });
  }

  const normalizedCheckNumber = params.checkNumber?.trim();
  const { payments, total } = normalizedCheckNumber
    ? await findErasByCheckNumber(oystehr, filterParams, normalizedCheckNumber, offset, pageSize)
    : await fetchErasPage(oystehr, filterParams, offset, pageSize);

  const claimResponsesByPrId = await fetchClaimResponsesByPaymentReconciliations(oystehr, payments);
  // process-era PaymentReconciliations carry no paymentIssuer; resolve the ClaimResponses' payers
  // as the fallback
  const payersByRef = await resolvePayersByRef(oystehr, [
    ...payments.map((pr) => pr.paymentIssuer?.reference),
    ...[...claimResponsesByPrId.values()].flat().map((cr) => cr.insurer?.reference),
  ]);
  const eras = payments.map((pr) => mapEra(pr, payersByRef, claimResponsesByPrId));

  return { eras, total, offset, pageSize };
}

// The claim search's tag semantics: values within one _tag param are ORed and separate params AND
// together, so 'all' takes a param per tag; one _tag:not per excluded tag drops an ERA carrying any.
export function eraTagFilterParams(params: Pick<SearchErasParams, 'tag' | 'tagMatch' | 'excludeTag'>): SearchParam[] {
  const filterParams: SearchParam[] = [];
  const included = params.tag ?? [];
  if (included.length) {
    const groups = params.tagMatch === 'all' ? included.map((tag) => [tag]) : [included];
    groups.forEach((group) =>
      filterParams.push({ name: '_tag', value: group.map((tag) => `${ERA_TAG_SYSTEM}|${tag}`).join(',') })
    );
  }
  params.excludeTag?.forEach((tag) => filterParams.push({ name: '_tag:not', value: `${ERA_TAG_SYSTEM}|${tag}` }));
  return filterParams;
}

const ERA_SORT_PARAM = {
  name: '_sort',
  value: '-created',
};

const SCAN_PAGE_SIZE = 200;
const CLAIM_RESPONSE_BATCH_CONCURRENCY = 5;

async function fetchErasPage(
  oystehr: Oystehr,
  filterParams: SearchParam[],
  offset: number,
  pageSize: number
): Promise<{
  payments: PaymentReconciliation[];
  total: number;
}> {
  const bundle = await oystehr.fhir.search<PaymentReconciliation>({
    resourceType: 'PaymentReconciliation',
    params: [
      ERA_SORT_PARAM,
      ...filterParams,
      {
        name: '_count',
        value: String(pageSize),
      },
      {
        name: '_offset',
        value: String(offset),
      },
    ],
  });
  return {
    payments: bundle.unbundle(),
    total: bundle.total ?? 0,
  };
}

async function findErasByCheckNumber(
  oystehr: Oystehr,
  filterParams: SearchParam[],
  checkNumber: string,
  offset: number,
  pageSize: number
): Promise<{
  payments: PaymentReconciliation[];
  total: number;
}> {
  const matchingIds: string[] = [];

  await fetchAllPages(async (scanOffset, count) => {
    const bundle = await oystehr.fhir.search<PaymentReconciliation>({
      resourceType: 'PaymentReconciliation',
      params: [
        ERA_SORT_PARAM,
        ...filterParams,
        {
          name: '_elements',
          value: 'id,identifier,paymentIdentifier',
        },
        {
          name: '_count',
          value: String(count),
        },
        {
          name: '_offset',
          value: String(scanOffset),
        },
      ],
    });
    for (const pr of bundle.unbundle()) {
      if (pr.id && eraCheckNumberMatches(pr, checkNumber)) matchingIds.push(pr.id);
    }
    return bundle;
  }, SCAN_PAGE_SIZE);

  const pageIds = matchingIds.slice(offset, offset + pageSize);
  if (pageIds.length === 0) {
    return {
      payments: [],
      total: matchingIds.length,
    };
  }

  const bundle = await oystehr.fhir.search<PaymentReconciliation>({
    resourceType: 'PaymentReconciliation',
    params: [
      {
        name: '_id',
        value: pageIds.join(','),
      },
      {
        name: '_count',
        value: String(pageIds.length),
      },
    ],
  });
  const byId = new Map(bundle.unbundle().map((pr) => [pr.id, pr]));

  return {
    payments: pageIds.map((id) => byId.get(id)).filter((pr): pr is PaymentReconciliation => !!pr),
    total: matchingIds.length,
  };
}

// For the given claims, return the ids of the PaymentReconciliations that adjudicated them.
async function findEraPaymentReconciliationIds(oystehr: Oystehr, claimIds: Set<string>): Promise<Set<string>> {
  const ids = [...claimIds];
  const BATCH = 100;
  const claimResponseBatches = await mapWithConcurrency(
    chunkThings(ids, BATCH),
    CLAIM_RESPONSE_BATCH_CONCURRENCY,
    async (batchIds) => {
      const bundle = await oystehr.fhir.search<ClaimResponse>({
        resourceType: 'ClaimResponse',
        params: [
          { name: 'request', value: batchIds.map((id) => `Claim/${id}`).join(',') },
          { name: '_elements', value: 'id,identifier,extension' },
          { name: '_count', value: '1000' },
        ],
      });
      return bundle.unbundle();
    }
  );

  const { paymentReconciliations } = await fetchClaimEraLinks(oystehr, claimResponseBatches.flat());
  return new Set(paymentReconciliations.map((pr) => pr.id).filter((id): id is string => !!id));
}

async function findMatchingClaimIds(oystehr: Oystehr, params: SearchErasParams): Promise<Set<string>> {
  const baseParams: SearchParam[] = [{ name: '_elements', value: 'id' }];
  if (params.claimStatus)
    baseParams.push({ name: '_tag', value: `${CURRENT_STATUS_TAG_SYSTEM}|${params.claimStatus}` });
  if (params.dosFrom) baseParams.push({ name: 'created', value: `ge${params.dosFrom}` });
  if (params.dosTo) baseParams.push({ name: 'created', value: `le${params.dosTo}` });
  if (params.patientId) baseParams.push({ name: 'patient', value: `Patient/${params.patientId}` });

  const paramsSets: SearchParam[][] = [];
  if (params.searchText) {
    paramsSets.push([...baseParams, { name: 'patient.name', value: params.searchText }]);
    paramsSets.push([
      ...baseParams,
      { name: 'identifier', value: CLAIM_PCN_IDENTIFIER_SYSTEM + '|' + params.searchText },
    ]);
  } else {
    paramsSets.push(baseParams);
  }

  const idsPerParamSet = await Promise.all(
    paramsSets.map(async (params) => {
      const setIds: string[] = [];
      await fetchAllPages(async (offset, count) => {
        const bundle = await oystehr.fhir.search<Claim>({
          resourceType: 'Claim',
          params: [...params, { name: '_count', value: String(count) }, { name: '_offset', value: String(offset) }],
        });
        const page = bundle.unbundle();
        for (const c of page) {
          if (c.id) setIds.push(c.id);
        }
        return bundle;
      }, SCAN_PAGE_SIZE);
      return setIds;
    })
  );

  return new Set(idsPerParamSet.flat());
}

function mapEra(
  pr: PaymentReconciliation,
  payersByRef: Map<string, Organization>,
  claimResponsesByPrId: Map<string, ClaimResponse[]>
): EraListItem {
  const claimResponses = claimResponsesByPrId.get(pr.id ?? '') ?? [];
  const payerRef =
    pr.paymentIssuer?.reference ?? claimResponses.find((cr) => cr.insurer?.reference)?.insurer?.reference;
  const payerOrg = payerRef ? payersByRef.get(payerRef) : undefined;

  const checkNumber = getEraCheckNumber(pr) ?? '';
  const counts = countEraClaims(claimResponses);

  return {
    id: pr.id ?? '',
    checkNumber,
    payerName: payerOrg?.name ?? pr.paymentIssuer?.display ?? '',
    billingProviderName: pr.requestor?.display ?? resolveEraPayee(claimResponses)?.name ?? '',
    source: getEraSource(pr),
    paymentDate: pr.paymentDate ?? pr.created ?? '',
    paymentAmount: pr.paymentAmount?.value ?? 0,
    claimCount: counts.total,
    matchedCount: counts.matched,
    unmatchedCount: counts.unmatched,
    tags: getEraTagNames(pr),
  };
}
