import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, Coding, ProvenanceAgent } from 'fhir/r4b';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { TagBillingClaimInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { isSystemManagedTagName } from 'utils/lib/types/data/billing/system-tags';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { commitClaimMetaTagsWithProvenance, resolveClaimActor } from '../provenance';
import { createBillingClient, fetchById, fetchDefinedTagNames } from '../shared';

export type TagBillingClaimParams = ValidatedZambdaInput<typeof TagBillingClaimInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'tag-billing-claim';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(TagBillingClaimInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const validatedInput = await complexValidation(oystehr, params, input.headers?.Authorization);
  const response = await performEffect(oystehr, params, validatedInput);
  return { statusCode: 200, body: JSON.stringify(response) };
});

// Adding a tag requires it to exist in the tags feature (the claim-detail UI only offers existing
// tags; this closes the API path). Removal stays unrestricted so an orphaned tag — one whose
// definition was deleted — can still be taken off a claim. System-managed tags are built into the
// system and always allowed.
export async function assertTagCanBeAdded(oystehr: Oystehr, params: TagBillingClaimParams): Promise<void> {
  if (params.action !== 'add' || isSystemManagedTagName(params.tagName)) return;
  const defined = await fetchDefinedTagNames(oystehr);
  if (!defined.has(params.tagName)) {
    throw INVALID_INPUT_ERROR(`unknown tag "${params.tagName}" — create it on the Tags page first`);
  }
}

interface TagClaimInput {
  agent: ProvenanceAgent;
  claim: Claim;
}

async function complexValidation(
  oystehr: Oystehr,
  params: TagBillingClaimParams,
  authorizationHeader: string | undefined
): Promise<TagClaimInput> {
  const [agentResult, tagResult, claimResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    assertTagCanBeAdded(oystehr, params),
    fetchById<Claim>(oystehr, 'Claim', params.claimId),
  ]);
  const agent = settledValueOrThrow(agentResult);
  settledValueOrThrow(tagResult);
  return { agent, claim: settledValueOrThrow(claimResult) };
}

async function performEffect(
  oystehr: Oystehr,
  params: TagBillingClaimParams,
  { agent, claim }: TagClaimInput
): Promise<{ ok: true }> {
  const existingTags = claim.meta?.tag ?? [];
  const hasTag = existingTags.some((t) => t.system === CLAIM_TAG_SYSTEM && t.code === params.tagName);

  let updatedTags: Coding[] | undefined;
  if (params.action === 'add' && !hasTag) {
    updatedTags = [...existingTags, { system: CLAIM_TAG_SYSTEM, code: params.tagName }];
  } else if (params.action === 'remove' && hasTag) {
    updatedTags = existingTags.filter((t) => !(t.system === CLAIM_TAG_SYSTEM && t.code === params.tagName));
  }
  if (!updatedTags) return { ok: true };

  await commitClaimMetaTagsWithProvenance(oystehr, claim, updatedTags, 'tagChange', agent);

  return { ok: true };
}
