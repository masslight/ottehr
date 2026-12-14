import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Organization } from 'fhir/r4b';
import { OYSTEHR_RCM_PAYER_CAPABILITY_ATTACHMENTS_URL, OYSTEHR_RCM_PAYER_ID_SYSTEM } from 'utils/lib/fhir/constants';
import { getPayerId } from 'utils/lib/helpers/helpers';
import {
  BillingPayerOption,
  PAYER_ATTACHMENTS_SUPPORT_VALUES,
  PayerAttachmentsSupport,
  SearchBillingPayersResponse,
} from 'utils/lib/types/data/billing/billing.types';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { createBillingClient } from '../shared';
import { SearchBillingPayersParams, validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'search-billing-payers';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

async function performEffect(
  oystehr: Oystehr,
  params: SearchBillingPayersParams
): Promise<SearchBillingPayersResponse> {
  // Payers live in the Oystehr RCM service. An ID lookup is a resolve, not a search — return
  // whatever it finds (including nothing) rather than falling through to the directory listing below.
  if (params.payerId) {
    const result = await oystehr.rcm.getPayer({ id: params.payerId });
    return { payers: result ? [mapPayer(result)] : [] };
  }
  // No name given: this is a plain directory listing (e.g. the Insurance Organizations page), so
  // page straight through the RCM service's own cursor instead of the typeahead's name+id merge below.
  if (!params.name) {
    const result = await oystehr.rcm.listPayers({
      ...(params.cursor ? { cursor: params.cursor } : {}),
      limit: params.limit ?? 50,
      sort: 'name',
      sortOrder: 'asc',
    });
    return { payers: result.data.map(mapPayer), nextCursor: result.metadata.nextCursor };
  }
  const { searchCursor } = params;
  const limit = params.limit ?? 50;
  // Skip the name or ID search once it has no more results.
  const [resultByName, resultById] = await Promise.all([
    searchCursor?.nameCursor === null
      ? undefined
      : oystehr.rcm.listPayers({
          name: params.name,
          limit,
          ...(searchCursor?.nameCursor ? { cursor: searchCursor.nameCursor } : {}),
        }),
    searchCursor?.idCursor === null
      ? undefined
      : oystehr.rcm.listPayers({
          id: params.name,
          limit,
          ...(searchCursor?.idCursor ? { cursor: searchCursor.idCursor } : {}),
        }),
  ]);
  const payers = [...(resultByName?.data ?? []), ...(resultById?.data ?? [])]
    .map((payer) => mapPayer(payer))
    .reduce((map, payer) => map.set(payer.id, payer), new Map<string, BillingPayerOption>())
    .values()
    .toArray();
  const nameCursor = resultByName?.metadata.nextCursor ?? null;
  const idCursor = resultById?.metadata.nextCursor ?? null;
  return {
    payers,
    nextCursor: nameCursor || idCursor ? JSON.stringify({ query: params.name, nameCursor, idCursor }) : null,
  };
}

function mapPayer(payer: Organization): BillingPayerOption {
  return {
    id: payer.id ?? '',
    name: payer.name ?? '',
    payerId: getPayerId(payer) ?? '',
    alternateNames: payer.alias ?? [],
    alternatePayerIds: (payer.identifier ?? [])
      .filter((identifier) => identifier.system === OYSTEHR_RCM_PAYER_ID_SYSTEM && identifier.use === 'old')
      .flatMap((identifier) => (identifier.value ? [identifier.value] : [])),
    addresses: payer.address ?? [],
    attachments: getAttachmentsSupport(payer),
  };
}

function getAttachmentsSupport(payer: Organization): PayerAttachmentsSupport | undefined {
  const value = payer.extension?.find((e) => e.url === OYSTEHR_RCM_PAYER_CAPABILITY_ATTACHMENTS_URL)?.valueString;
  return (PAYER_ATTACHMENTS_SUPPORT_VALUES as readonly string[]).includes(value ?? '')
    ? (value as PayerAttachmentsSupport)
    : undefined;
}
