import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { ClaimResponse, ProvenanceAgent } from 'fhir/r4b';
import { codeableConcept, makeOptimisticLockIfMatchHeader } from 'utils/lib/fhir/helpers';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { CODE_SYSTEM_CLAIM_TYPE } from 'utils/lib/helpers/rcm/constants';
import {
  UnmatchClaimResponseInput,
  UnmatchClaimResponseInputSchema,
} from 'utils/lib/types/data/billing/billing.schemas';
import { MISSING_REQUEST_BODY, MISSING_REQUEST_SECRETS } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { validateJsonBody } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { safeValidate } from '../../shared/validation';
import { claimMatchHistoryRequests, matchFieldsPatchOperations, UNMATCH_FIELDS } from '../claim-response-match';
import { assertClaimResponseEraNotVoided } from '../era-write';
import { resolveClaimActor } from '../provenance';
import { createBillingClient } from '../shared';

const UNKNOWN_REFERENCE = {
  display: 'Unknown',
};

let m2mToken: string;
const ZAMBDA_NAME = 'unmatch-claim-response';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const validatedInput = await complexValidation(oystehr, params, input.headers?.Authorization);
  const response = await performEffect(oystehr, validatedInput);

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

interface UnmatchClaimResponseResources {
  agent: ProvenanceAgent;
  claimResponse: ClaimResponse;
}

export async function complexValidation(
  oystehr: Oystehr,
  params: Params,
  authorizationHeader: string | undefined
): Promise<UnmatchClaimResponseResources> {
  const [agentResult, claimResponseResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    oystehr.fhir
      .get<ClaimResponse>({
        resourceType: 'ClaimResponse',
        id: params.claimResponseId,
      })
      .then(async (claimResponse) => {
        await assertClaimResponseEraNotVoided(oystehr, claimResponse);
        return claimResponse;
      }),
  ]);
  return { agent: settledValueOrThrow(agentResult), claimResponse: settledValueOrThrow(claimResponseResult) };
}

export async function performEffect(
  oystehr: Oystehr,
  { agent, claimResponse }: UnmatchClaimResponseResources
): Promise<ClaimResponse> {
  const containedClaim = claimResponse.contained?.find((resource) => resource.resourceType === 'Claim');
  const containedPatient = claimResponse.contained?.find((resource) => resource.resourceType === 'Patient');
  const unmatched: ClaimResponse = {
    ...claimResponse,
    request: containedClaim
      ? {
          reference: '#' + containedClaim?.id,
        }
      : UNKNOWN_REFERENCE,
    insurer: containedClaim?.insurer ?? UNKNOWN_REFERENCE,
    patient: containedClaim
      ? {
          reference: '#' + containedPatient?.id,
        }
      : UNKNOWN_REFERENCE,
    type: codeableConcept('unknown', CODE_SYSTEM_CLAIM_TYPE, 'Unknown'),
  };

  const bundle = await oystehr.fhir.transaction({
    requests: [
      getPatchBinary({
        resourceType: 'ClaimResponse',
        resourceId: claimResponse.id!,
        // Fails if a void cancelled the response after the check above.
        ifMatch: makeOptimisticLockIfMatchHeader(claimResponse),
        patchOperations: matchFieldsPatchOperations(unmatched, UNMATCH_FIELDS),
      }),
      ...claimMatchHistoryRequests({
        before: claimResponse,
        after: unmatched,
        agent,
      }),
    ],
  });
  return bundle.unbundle()[0] as ClaimResponse;
}

interface Params extends UnmatchClaimResponseInput {
  secrets: ZambdaInput['secrets'];
}

function validateRequestParameters(input: ZambdaInput): Params {
  if (!input.body) throw MISSING_REQUEST_BODY;
  if (!input.secrets) throw MISSING_REQUEST_SECRETS;

  const data = safeValidate(UnmatchClaimResponseInputSchema, validateJsonBody(input));

  return {
    ...data,
    secrets: input.secrets,
  };
}
