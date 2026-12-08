import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, ProvenanceAgent } from 'fhir/r4b';
import { AddClaimAttachmentInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { AddClaimAttachmentResponse } from 'utils/lib/types/data/billing/billing.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { attachClaimDocument } from '../claim-attachments';
import { resolveClaimActor } from '../provenance';
import { createBillingClient, fetchById } from '../shared';

type AddClaimAttachmentParams = ValidatedZambdaInput<typeof AddClaimAttachmentInputSchema>;

interface ClaimAttachmentInput {
  agent: ProvenanceAgent;
  claim: FhirResourceReturnValue<Claim>;
}

let m2mToken: string;

export const index = wrapHandler('add-claim-attachment', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(AddClaimAttachmentInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const validatedInput = await complexValidation(oystehr, params, input.headers?.Authorization);
  const result = await performEffect(oystehr, params, validatedInput);
  return { statusCode: 200, body: JSON.stringify(result) };
});

export async function complexValidation(
  oystehr: Oystehr,
  params: AddClaimAttachmentParams,
  authorizationHeader: string | undefined
): Promise<ClaimAttachmentInput> {
  const [agentResult, claimResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    fetchById<Claim>(oystehr, 'Claim', params.claimId),
  ]);
  return { agent: settledValueOrThrow(agentResult), claim: settledValueOrThrow(claimResult) };
}

export async function performEffect(
  oystehr: Oystehr,
  params: AddClaimAttachmentParams,
  { agent, claim }: ClaimAttachmentInput
): Promise<AddClaimAttachmentResponse> {
  return attachClaimDocument({
    oystehr,
    claim,
    name: params.name,
    fileName: params.fileName,
    reportTypeCode: params.reportTypeCode,
    contentType: params.mimeType,
    secrets: params.secrets,
    agent,
  });
}
