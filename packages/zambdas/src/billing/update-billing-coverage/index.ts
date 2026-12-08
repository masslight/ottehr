import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import { Account, Coverage, Organization, ProvenanceAgent, RelatedPerson } from 'fhir/r4b';
import { setCoveragePlanType } from 'utils/lib/fhir/billing';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { UpdateBillingCoverageInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { APIErrorCode, FHIR_RESOURCE_NOT_FOUND, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { resolvePayerOrganization } from '../custom-insurance-org.helpers';
import { commitClaimResourceChange, diffResources, resolveClaimActor } from '../provenance';
import {
  BillingFhirResource,
  buildSubscriberRelatedPerson,
  coverageInsuranceTypeLabel,
  createBillingClient,
  fetchById,
  findById,
  findCoverageOfType,
  getPatientAccounts,
  reconcileAccountsForCoverage,
  setCoveragePayer,
  setCoverageRelationship,
} from '../shared';

type UpdateBillingCoverageParams = ValidatedZambdaInput<typeof UpdateBillingCoverageInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'update-billing-coverage';

interface ComplexValidationResult {
  patientId: string;
  coverage: Coverage;
  agent?: ProvenanceAgent;
  accounts: Account[];
  payerOrg?: Organization;
  currentSubscriber?: RelatedPerson;
}

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(UpdateBillingCoverageInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const cvo = await complexValidation(params, oystehr, input.headers?.Authorization);

  const response = await performEffect(oystehr, params, cvo);
  return { statusCode: 200, body: JSON.stringify(response) };
});

async function complexValidation(
  params: UpdateBillingCoverageParams,
  oystehr: Oystehr,
  authorizationHeader: string | undefined
): Promise<ComplexValidationResult> {
  const [coverageResult, agentResult] = await Promise.allSettled([
    (async () => {
      const coverage = await fetchById<Coverage>(oystehr, 'Coverage', params.coverageId);
      const patientId = getIdFromReference(coverage.beneficiary?.reference);
      if (!patientId) throw FHIR_RESOURCE_NOT_FOUND('Patient');

      // Don't let this coverage take an insurance type another active coverage already holds.
      if (params.insuranceType !== undefined) {
        const occupying = await findCoverageOfType(oystehr, patientId, params.insuranceType, params.coverageId);
        if (occupying) {
          throw {
            code: APIErrorCode.ALREADY_EXISTS,
            message: `This patient already has a ${coverageInsuranceTypeLabel(
              params.insuranceType
            )} coverage. Remove or change it before assigning another.`,
          };
        }
      }
      return { coverage, patientId };
    })(),
    // A claim-scoped edit (the claim screen editing the claim's coverage working copy) is recorded in
    // that claim's history, so it needs the acting user; master-screen edits carry no claim context
    // and keep working without a resolvable caller.
    params.claimId ? resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets) : undefined,
  ]);
  const { coverage, patientId } = settledValueOrThrow(coverageResult);
  const agent = settledValueOrThrow(agentResult);

  const currentSubscriberId = params.relationship
    ? getIdFromReference(coverage.subscriber?.reference, 'RelatedPerson')
    : undefined;
  const [accountsResult, payerOrgResult, currentSubscriberResult] = await Promise.allSettled([
    params.insuranceType !== undefined ? getPatientAccounts(oystehr, patientId) : [],
    params.payerId ? resolvePayerOrganization(oystehr, params.payerId) : undefined,
    currentSubscriberId ? findById<RelatedPerson>(oystehr, 'RelatedPerson', currentSubscriberId) : undefined,
  ]);

  return {
    patientId,
    coverage,
    agent,
    accounts: settledValueOrThrow(accountsResult),
    payerOrg: settledValueOrThrow(payerOrgResult),
    currentSubscriber: settledValueOrThrow(currentSubscriberResult),
  };
}

export async function performEffect(
  oystehr: Oystehr,
  params: UpdateBillingCoverageParams,
  cvo: ComplexValidationResult
): Promise<{ id: string | undefined }> {
  const { patientId, agent, accounts, payerOrg, currentSubscriber } = cvo;
  let coverage = structuredClone(cvo.coverage);

  // Coverage status is not part of the billing product model; keep every coverage active.
  coverage.status = 'active';

  const effectiveMemberId = params.memberId ?? coverage.subscriberId ?? '';
  const effectiveGroupNumber = params.groupNumber ?? coverage.class?.[0]?.value ?? '';
  if (payerOrg) {
    // Re-pointing the payer rebuilds payor reference, coverage class, and the member-id identifier.
    setCoveragePayer(coverage, payerOrg, effectiveMemberId, effectiveGroupNumber);
    coverage.subscriberId = effectiveMemberId;
  } else {
    if (params.memberId !== undefined) {
      coverage.subscriberId = params.memberId;
      if (coverage.identifier?.[0]) coverage.identifier[0].value = params.memberId;
    }
    if (params.groupNumber !== undefined) {
      if (!params.groupNumber) throw INVALID_INPUT_ERROR('groupNumber can only be cleared together with payerId');
      if (coverage.class?.[0]) coverage.class[0].value = params.groupNumber;
    }
  }

  // RelatedPerson create/update happens before the Coverage PUT; a delete happens after (so the
  // coverage no longer references it). All of it goes in one transaction.
  const preCoverageRequests: BatchInputRequest<BillingFhirResource>[] = [];
  const postCoverageRequests: BatchInputRequest<BillingFhirResource>[] = [];

  let newSubscriber: RelatedPerson | undefined;
  if (params.relationship) {
    setCoverageRelationship(coverage, params.relationship);

    if (params.relationship === 'Self' || !params.policyHolder) {
      coverage.subscriber = { reference: `Patient/${patientId}` };
      if (currentSubscriber?.id) {
        postCoverageRequests.push({ method: 'DELETE', url: `RelatedPerson/${currentSubscriber.id}` });
      }
    } else {
      newSubscriber = buildSubscriberRelatedPerson(patientId, params.relationship, params.policyHolder);
      if (currentSubscriber?.id) {
        newSubscriber.id = currentSubscriber.id;
        preCoverageRequests.push({
          method: 'PUT',
          url: `RelatedPerson/${currentSubscriber.id}`,
          resource: newSubscriber,
        });
        coverage.subscriber = { reference: `RelatedPerson/${currentSubscriber.id}` };
      } else {
        const subscriberUrn = `urn:uuid:${randomUUID()}`;
        preCoverageRequests.push({
          method: 'POST',
          url: '/RelatedPerson',
          resource: newSubscriber,
          fullUrl: subscriberUrn,
        });
        coverage.subscriber = { reference: subscriberUrn };
      }
    }
  }

  if (params.planType) {
    coverage = setCoveragePlanType(coverage, params.planType);
  }

  // Moving insurance type re-homes the coverage to the right account (PBILLACCT vs WCOMPACCT).
  const accountRequests =
    params.insuranceType !== undefined
      ? reconcileAccountsForCoverage(accounts, patientId, `Coverage/${params.coverageId}`, params.insuranceType)
      : [];

  if (params.claimId && agent) {
    // Claim-scoped edit: write the coverage update and its claim-history Provenance in the same
    // transaction. Policy-holder edits ride on the subscriber RelatedPerson, which the coverage
    // projection can't see — fold them in as `policyHolder.*` changes, mirroring update-billing-claim.
    const policyHolderChanges = diffResources(currentSubscriber, newSubscriber).map((change) => ({
      ...change,
      field: `policyHolder.${change.field}`,
      label: `Policy Holder ${change.label}`,
    }));
    await commitClaimResourceChange(oystehr, {
      resource: coverage,
      before: cvo.coverage,
      agent,
      claimReference: `Claim/${params.claimId}`,
      extraChanges: policyHolderChanges,
      preRequests: preCoverageRequests,
      postRequests: [...accountRequests, ...postCoverageRequests],
    });
    return { id: params.coverageId };
  }

  const requests: BatchInputRequest<BillingFhirResource>[] = [
    ...preCoverageRequests,
    { method: 'PUT', url: `Coverage/${params.coverageId}`, resource: coverage },
    ...accountRequests,
    ...postCoverageRequests,
  ];

  await oystehr.fhir.transaction<BillingFhirResource>({ requests });
  return { id: params.coverageId };
}
