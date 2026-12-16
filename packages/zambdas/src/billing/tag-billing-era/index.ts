import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Coding, FhirResource, PaymentReconciliation } from 'fhir/r4b';
import { ERA_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { TagBillingEraInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { OkResponse } from 'utils/lib/types/data/billing/billing.types';
import { isSystemManagedTagName } from 'utils/lib/types/data/billing/system-tags';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { eraMetaTagsPatchRequest } from '../era-write';
import { createBillingClient, fetchById, fetchDefinedTagNames } from '../shared';

export type TagBillingEraParams = ValidatedZambdaInput<typeof TagBillingEraInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'tag-billing-era';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(TagBillingEraInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  await complexValidation(oystehr, params);
  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

// As with claims, an added tag must exist in the tags feature, while removal stays unrestricted so
// an orphaned tag can still be taken off. System-managed tags describe claims (holds, accidents,
// secondary submission), so an ERA can't take one.
export async function complexValidation(oystehr: Oystehr, params: TagBillingEraParams): Promise<void> {
  if (params.action !== 'add') return;
  if (isSystemManagedTagName(params.tagName)) {
    throw INVALID_INPUT_ERROR(`"${params.tagName}" is a system-managed claim tag and can't be applied to an ERA`);
  }
  const defined = await fetchDefinedTagNames(oystehr);
  if (!defined.has(params.tagName)) {
    throw INVALID_INPUT_ERROR(`unknown tag "${params.tagName}" — create it on the Tags page first`);
  }
}

// Tags label an ERA without changing the remit, so a voided ERA can be tagged too.
export async function performEffect(oystehr: Oystehr, params: TagBillingEraParams): Promise<OkResponse> {
  const era = await fetchById<PaymentReconciliation>(oystehr, 'PaymentReconciliation', params.eraId);

  const existingTags = era.meta?.tag ?? [];
  const isThisTag = (tag: Coding): boolean => tag.system === ERA_TAG_SYSTEM && tag.code === params.tagName;
  const hasTag = existingTags.some(isThisTag);

  let updatedTags: Coding[] | undefined;
  if (params.action === 'add' && !hasTag) {
    updatedTags = [...existingTags, { system: ERA_TAG_SYSTEM, code: params.tagName }];
  } else if (params.action === 'remove' && hasTag) {
    updatedTags = existingTags.filter((tag) => !isThisTag(tag));
  }
  if (!updatedTags) return { ok: true };

  await oystehr.fhir.transaction<FhirResource>({
    requests: [eraMetaTagsPatchRequest(era, updatedTags)],
  });
  return { ok: true };
}
