import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, ProvenanceAgent } from 'fhir/r4b';
import { OkResponse } from 'utils/lib/types/data/billing/billing.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { truncateForLog } from '../../shared/logging';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { commitClaimNote, resolveClaimActor } from '../provenance';
import { createBillingClient, fetchById } from '../shared';
import { AddClaimNoteParams, validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'add-billing-claim-note';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  const params = validateRequestParameters(input);
  console.groupEnd();
  const { secrets, userToken } = params;

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createBillingClient(m2mToken, secrets);

  console.group('complexValidation');
  const validatedInput = await complexValidation(oystehr, params, userToken);
  console.groupEnd();
  console.debug('complexValidation success');

  console.group('performEffect');
  const response = await performEffect(oystehr, params, validatedInput);
  console.groupEnd();
  console.debug('performEffect success', truncateForLog(response));

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

interface ClaimNoteInput {
  agent: ProvenanceAgent;
  claim: Claim;
}

export async function complexValidation(
  oystehr: Oystehr,
  params: AddClaimNoteParams,
  authorizationHeader: string | undefined
): Promise<ClaimNoteInput> {
  const [agentResult, claimResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    fetchById<Claim>(oystehr, 'Claim', params.claimId),
  ]);
  return { agent: settledValueOrThrow(agentResult), claim: settledValueOrThrow(claimResult) };
}

export async function performEffect(
  oystehr: Oystehr,
  params: AddClaimNoteParams,
  { agent, claim }: ClaimNoteInput
): Promise<OkResponse> {
  await commitClaimNote(oystehr, claim, params.message, agent);

  return { ok: true };
}
