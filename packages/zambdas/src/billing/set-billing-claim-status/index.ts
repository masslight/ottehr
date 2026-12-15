import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, ProvenanceAgent } from 'fhir/r4b';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { CLAIM_STATUS_FIELDS_BY_KEY, getClaimStatusFieldValue } from 'utils/lib/types/data/billing/claim-status';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { applyClaimStatusField, commitClaimMetaTagsWithProvenance, resolveClaimActor } from '../provenance';
import { assertValidClaimStatusField, buildUpdatedClaimStatusTags, createBillingClient, fetchById } from '../shared';
import { SetClaimStatusParams, validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'set-billing-claim-status';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const validatedInput = await complexValidation(oystehr, params, input.headers?.Authorization);
  const response = await performEffect(oystehr, params, validatedInput);
  return { statusCode: 200, body: JSON.stringify(response) };
});

interface SetClaimStatusInput {
  agent: ProvenanceAgent;
  value: string;
  claim: Claim;
}

export async function complexValidation(
  oystehr: Oystehr,
  params: SetClaimStatusParams,
  authorizationHeader: string | undefined
): Promise<SetClaimStatusInput> {
  const [agentResult, claimResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    (async () => {
      const value = assertValidClaimStatusField(params.field, params.value ?? null);
      return { value, claim: await fetchById<Claim>(oystehr, 'Claim', params.claimId) };
    })(),
  ]);
  return { agent: settledValueOrThrow(agentResult), ...settledValueOrThrow(claimResult) };
}

export async function performEffect(
  oystehr: Oystehr,
  params: SetClaimStatusParams,
  { agent, value, claim }: SetClaimStatusInput
): Promise<{ ok: true }> {
  const enteringNewStage =
    params.field === 'arStage' &&
    !!value &&
    value !== getClaimStatusFieldValue(claim, CLAIM_STATUS_FIELDS_BY_KEY.arStage);

  if (!enteringNewStage) {
    await applyClaimStatusField(oystehr, claim, params.field, value, agent);
    return { ok: true };
  }

  // A claim entering a new AR stage never auto-runs that stage's rules engine. Instead it is held:
  // the Hold tag rides along with the stage change (one transaction, one history record) so the
  // biller preps the claim and chooses when to run the rules (Submit claim / Prepare for invoice).
  let updatedTags = buildUpdatedClaimStatusTags(claim, params.field, value);
  const alreadyHeld = updatedTags.some((t) => t.system === CLAIM_TAG_SYSTEM && t.code === HOLD_TAG_NAME);
  if (!alreadyHeld) updatedTags = [...updatedTags, { system: CLAIM_TAG_SYSTEM, code: HOLD_TAG_NAME }];
  await commitClaimMetaTagsWithProvenance(oystehr, claim, updatedTags, 'statusChange', agent);

  return { ok: true };
}
