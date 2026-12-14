import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Location, ProvenanceAgent } from 'fhir/r4b';
import { makeOptimisticLockIfMatchHeader } from 'utils/lib/fhir/helpers';
import { SaveServiceFacilityInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { truncateForLog } from '../../shared/logging';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { commitClaimResourceChange, resolveClaimActor } from '../provenance';
import { applyServiceFacilityInput } from '../service-facility.helpers';
import { createBillingClient, fetchById } from '../shared';

type SaveServiceFacilityParams = ValidatedZambdaInput<typeof SaveServiceFacilityInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'save-billing-service-facility';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  const params = validateWithSchema(SaveServiceFacilityInputSchema, input);
  const { secrets } = params;
  console.groupEnd();

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createBillingClient(m2mToken, secrets);

  console.group('complexValidation');
  const { existing, agent } = await complexValidation(oystehr, params, input.headers?.Authorization);
  console.groupEnd();
  console.debug('complexValidation success', existing);

  console.group('performEffect');
  const response = await performEffect(oystehr, params, existing, agent);
  console.groupEnd();
  console.debug('performEffect success', truncateForLog(response));

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

export async function complexValidation(
  oystehr: Oystehr,
  params: SaveServiceFacilityParams,
  authorizationHeader: string | undefined
): Promise<{ existing: Location | undefined; agent: ProvenanceAgent | undefined }> {
  const { facilityId } = params;

  const [existingResult, agentResult] = await Promise.allSettled([
    // Duplicate NPI/CLIA numbers are allowed (e.g. several sites billed under one NPI); the UI warns
    // about them via search-billing-service-facilities instead of blocking the save.
    facilityId ? fetchById<Location>(oystehr, 'Location', facilityId) : undefined,
    // A claim-scoped edit (the claim screen editing the claim's facility working copy) is recorded in
    // that claim's history, so it needs the acting user; master-screen edits carry no claim context
    // and keep working without a resolvable caller.
    params.claimId ? resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets) : undefined,
  ]);
  const existing = settledValueOrThrow(existingResult);
  const agent = settledValueOrThrow(agentResult);

  return { existing, agent };
}

export async function performEffect(
  oystehr: Oystehr,
  params: SaveServiceFacilityParams,
  existing: Location | undefined,
  agent?: ProvenanceAgent
): Promise<{ id: string | undefined }> {
  const location = applyServiceFacilityInput(params, existing);

  if (existing) {
    if (params.claimId && agent) {
      // Write the update and its claim-history Provenance in one transaction, keeping the same
      // optimistic lock the plain update uses.
      await commitClaimResourceChange(oystehr, {
        resource: location,
        before: existing,
        agent,
        claimReference: `Claim/${params.claimId}`,
        ifMatch: makeOptimisticLockIfMatchHeader(existing),
      });
      return { id: location.id };
    }
    const updated = await oystehr.fhir.update<Location>(location, {
      optimisticLockingVersionId: existing.meta?.versionId,
    });
    return { id: updated.id };
  }

  // A create is never claim-scoped: the facility only enters a claim via the subsequent attach,
  // which records the claim's facility change itself.
  const created = await oystehr.fhir.create<Location>(location);
  return { id: created.id };
}
