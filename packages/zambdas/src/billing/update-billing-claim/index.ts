import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import {
  Claim,
  Coverage,
  FhirResource,
  Location,
  Organization,
  Patient,
  Practitioner,
  ProvenanceAgent,
  Reference,
  RelatedPerson,
} from 'fhir/r4b';
import { applyClaimNonInsurancePayerTag, claimNonInsurancePayerExtension } from 'utils/lib/fhir/billing';
import {
  codeableConcept,
  isVersionConflictError,
  makeOptimisticLockIfMatchHeader,
  setNpi,
} from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  CLAIM_ACCIDENT_STATE_EXTENSION_URL,
  CLAIM_ACCIDENT_TYPE,
  CLAIM_ACCIDENT_TYPE_EXTENSION_URLS,
  CLAIM_ACCIDENT_TYPES,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE,
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
  CODE_SYSTEM_HL7_HCPCS,
  CODE_SYSTEM_ICD_10,
  CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER,
  CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
} from 'utils/lib/helpers/rcm/constants';
import {
  BillingPolicyHolderInput,
  BillingSubscriberRelationship,
  UpdateBillingResourceInputSchema,
} from 'utils/lib/types/data/billing/billing.schemas';
import { CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { CLAIM_VERSION_CONFLICT_ERROR, FHIR_RESOURCE_NOT_FOUND, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { fhirValidationErrorToApiError } from '../../shared/errors';
import { removeExtension, updateExtension } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { resolvePayerOrganization } from '../custom-insurance-org.helpers';
import { isNonInsuranceOrganization } from '../non-insurance-org.helpers';
import { commitClaimResourceChange, diffResources, resolveClaimActor } from '../provenance';
import {
  assertOrderingProvidersExist,
  attachCoverageToClaim,
  buildAddress,
  buildClaimCoverageCopies,
  buildClaimItemDrugDetail,
  buildDiagnosisSequence,
  buildPayorReference,
  buildSubscriberRelatedPerson,
  claimHasRealCoverage,
  CODE_SYSTEM_NUBC_REVENUE,
  createBillingClient,
  ensureClaimInsurance,
  EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
  EXTENSION_CLAIM_FACILITY_TYPE_CODE,
  EXTENSION_CLAIM_FREQUENCY_CODE,
  EXTENSION_CLAIM_MEDICARE_SECONDARY_CODE,
  EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
  EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
  fetchById,
  findById,
  getClaimTypeCoding,
  payerDisplay,
  prepareWorkingCopy,
  removeClaimSupportingInfo,
  resolvePayersByRef,
  resourceDisplayName,
  setClaimItemOrderingProviders,
  setClaimItemPriorAuthorizationNumbers,
  setClaimPriorAuthorizationNumber,
  setClaimRenderingProviderCareTeam,
  setClia,
  setCoverageRelationship,
  setTaxId,
  setTaxonomy,
  updateClaimSupportingInfo,
} from '../shared';

type UpdateBillingClaimParams = ValidatedZambdaInput<typeof UpdateBillingResourceInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'update-billing-claim';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(UpdateBillingResourceInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const agent = await resolveClaimActor('caller', oystehr, input.headers?.Authorization, params.secrets);

  let response: Awaited<ReturnType<typeof performEffect>>;
  try {
    const prepared = params.resourceType === 'Claim' ? await prepareClaimUpdate(oystehr, params) : {};
    response = await performEffect(oystehr, { ...params, ...prepared }, agent);
  } catch (error) {
    throw fhirValidationErrorToApiError(error) ?? error;
  }
  return { statusCode: 200, body: JSON.stringify(response) };
});

// The insurer (payer reference + display) of each claim coverage, keyed by `Coverage/{id}`.
type InsurerByCoverageRef = Map<string, Reference>;

// What a Claim update reads before it starts writing (see prepareClaimUpdate).
interface PreparedClaimUpdate {
  // The claim as read; the update is applied to it and written only if it is still this version.
  claim?: Claim;
  // Lets the effect re-point Claim.insurer without reading anything.
  promotableInsurers?: InsurerByCoverageRef;
}

type UpdateBillingClaimEffectInput = UpdateBillingClaimParams & PreparedClaimUpdate;

// Reads the claim once, plus what the effect would otherwise look up between its writes. The effect
// updates this same read and writes it with If-Match, so a concurrent edit made at any point after it
// fails the write instead of being overwritten.
export async function prepareClaimUpdate(
  oystehr: Oystehr,
  params: Extract<UpdateBillingClaimParams, { resourceType: 'Claim' }>
): Promise<Required<PreparedClaimUpdate>> {
  const claim = await fetchById<Claim>(oystehr, 'Claim', params.resourceId);
  const promotableInsurers = params.fields.removeCoverage
    ? await resolvePromotableInsurers(oystehr, claim, params.fields.removeCoverage)
    : new Map();
  return { claim, promotableInsurers };
}

// Removing the focal coverage promotes the next one, and Claim.insurer must follow it. The promoted
// coverage's insurer is read here, before the effect starts writing, so a failed lookup cannot leave
// behind the working copies the same request creates. A promoted coverage without a payor gets no
// entry, and the effect then clears Claim.insurer.
export async function resolvePromotableInsurers(
  oystehr: Oystehr,
  claim: Claim,
  removeCoverage: string
): Promise<InsurerByCoverageRef> {
  const removedRef = `Coverage/${removeCoverage}`;
  const insurance = [...(claim.insurance ?? [])].sort((a, b) => a.sequence - b.sequence);
  if (!insurance.find((entry) => entry.coverage.reference === removedRef)?.focal) return new Map();
  const promotedRef = insurance
    .map((entry) => entry.coverage.reference)
    .find((ref): ref is string => !!ref?.startsWith('Coverage/') && ref !== removedRef);
  if (!promotedRef) return new Map();
  const promoted = await findById<Coverage>(oystehr, 'Coverage', promotedRef.slice('Coverage/'.length));
  // The reference comes from the stored claim, not the caller: a missing coverage is broken data, so it
  // fails as an internal error (reported to Sentry) rather than a not-found answer to the caller.
  if (!promoted) throw new Error(`Claim/${claim.id} references ${promotedRef}, which does not exist`);
  const payerRef = promoted.payor?.[0]?.reference;
  if (!payerRef) return new Map();
  const display = payerDisplay((await resolvePayersByRef(oystehr, [payerRef])).get(payerRef));
  return new Map([[promotedRef, { reference: payerRef, display }]]);
}

// Only fields present in the request are touched. Each branch snapshots the resource before mutating
// so the change can be recorded as a Provenance written in the same transaction as the update.
export async function performEffect(
  oystehr: Oystehr,
  params: UpdateBillingClaimEffectInput,
  agent: ProvenanceAgent
): Promise<{ id: string | undefined }> {
  const claimReference = `Claim/${params.claimId}`;
  switch (params.resourceType) {
    case 'Claim':
      return attachClaimResources(oystehr, params, agent);
    case 'Patient': {
      const patient = await fetchById<Patient>(oystehr, 'Patient', params.resourceId);
      const before = structuredClone(patient);
      const { fields } = params;
      applyName(patient, fields.firstName, fields.lastName);
      if (fields.dob !== undefined) patient.birthDate = fields.dob;
      if (fields.gender !== undefined) patient.gender = fields.gender as Patient['gender'];
      if (fields.address !== undefined) patient.address = [buildAddress(fields.address)];
      return commitClaimResourceChange(oystehr, { resource: patient, before, agent, claimReference });
    }
    case 'Practitioner': {
      const practitioner = await fetchById<Practitioner>(oystehr, 'Practitioner', params.resourceId);
      const before = structuredClone(practitioner);
      const { fields } = params;
      applyName(practitioner, fields.firstName, fields.lastName);
      if (fields.npi !== undefined) setNpi(practitioner, fields.npi);
      if (fields.taxId !== undefined) setTaxId(practitioner, fields.taxId);
      if (fields.taxonomyCode !== undefined) setTaxonomy(practitioner, fields.taxonomyCode);
      return commitClaimResourceChange(oystehr, { resource: practitioner, before, agent, claimReference });
    }
    case 'Coverage': {
      const coverage = await fetchById<Coverage>(oystehr, 'Coverage', params.resourceId);
      const before = structuredClone(coverage);
      const { fields } = params;
      if (fields.subscriberId !== undefined) coverage.subscriberId = fields.subscriberId;
      if (fields.relationship === undefined) {
        return commitClaimResourceChange(oystehr, { resource: coverage, before, agent, claimReference });
      }
      return saveCoverageSubscriber({
        oystehr,
        coverage,
        relationship: fields.relationship,
        policyHolder: fields.policyHolder,
        before,
        agent,
        claimReference,
      });
    }
    case 'Location': {
      const facility = await fetchById<Location>(oystehr, 'Location', params.resourceId);
      const before = structuredClone(facility);
      const { fields } = params;
      if (fields.name !== undefined) facility.name = fields.name;
      if (fields.npi !== undefined) setNpi(facility, fields.npi);
      if (fields.clia !== undefined) setClia(facility, fields.clia);
      if (fields.address !== undefined) facility.address = buildAddress(fields.address);
      return commitClaimResourceChange(oystehr, { resource: facility, before, agent, claimReference });
    }
    case 'Organization': {
      const organization = await fetchById<Organization>(oystehr, 'Organization', params.resourceId);
      const before = structuredClone(organization);
      const { fields } = params;
      if (fields.name !== undefined) organization.name = fields.name;
      if (fields.npi !== undefined) setNpi(organization, fields.npi);
      if (fields.taxId !== undefined) setTaxId(organization, fields.taxId);
      if (fields.taxonomyCode !== undefined) setTaxonomy(organization, fields.taxonomyCode);
      return commitClaimResourceChange(oystehr, { resource: organization, before, agent, claimReference });
    }
  }
}

// Mirror update-billing-coverage: relationship/policy-holder edits also create/update/delete the
// working-copy subscriber RelatedPerson, so the coverage and the person are written in one transaction.
// Policy-holder edits are recorded as `policyHolder.*` change entries on the Coverage's Provenance.
async function saveCoverageSubscriber(input: {
  oystehr: Oystehr;
  coverage: Coverage;
  relationship: BillingSubscriberRelationship;
  policyHolder?: BillingPolicyHolderInput;
  before: Coverage;
  agent: ProvenanceAgent;
  claimReference: string;
}): Promise<{ id: string | undefined }> {
  const { oystehr, coverage, relationship, policyHolder, before, agent, claimReference } = input;
  const patientId = getIdFromReference(coverage.beneficiary?.reference);
  if (!patientId) throw FHIR_RESOURCE_NOT_FOUND('Patient');

  setCoverageRelationship(coverage, relationship);
  const currentRef = coverage.subscriber?.reference;
  const currentSubscriberId = getIdFromReference(currentRef, 'RelatedPerson');
  const currentSubscriber = currentSubscriberId
    ? await fetchById<RelatedPerson>(oystehr, 'RelatedPerson', currentSubscriberId)
    : undefined;

  const pre: BatchInputRequest<FhirResource>[] = [];
  const post: BatchInputRequest<FhirResource>[] = [];
  let newSubscriber: RelatedPerson | undefined;
  if (relationship === 'Self' || !policyHolder) {
    coverage.subscriber = { reference: `Patient/${patientId}` };
    if (currentSubscriberId) post.push({ method: 'DELETE', url: `RelatedPerson/${currentSubscriberId}` });
  } else {
    newSubscriber = buildSubscriberRelatedPerson(patientId, relationship, policyHolder);
    if (currentSubscriberId) {
      newSubscriber.id = currentSubscriberId;
      pre.push({ method: 'PUT', url: `RelatedPerson/${currentSubscriberId}`, resource: newSubscriber });
      coverage.subscriber = { reference: `RelatedPerson/${currentSubscriberId}` };
    } else {
      const urn = `urn:uuid:${randomUUID()}`;
      pre.push({ method: 'POST', url: '/RelatedPerson', resource: newSubscriber, fullUrl: urn });
      coverage.subscriber = { reference: urn };
    }
  }

  const policyHolderChanges = diffResources(currentSubscriber, newSubscriber).map((change) => ({
    ...change,
    field: `policyHolder.${change.field}`,
    label: `Policy Holder ${change.label}`,
  }));

  return commitClaimResourceChange(oystehr, {
    resource: coverage,
    before,
    agent,
    claimReference,
    extraChanges: policyHolderChanges,
    preRequests: pre,
    postRequests: post,
  });
}

// Working copy of the chosen original + claim reference, same wiring as create-billing-claim.
async function attachClaimResources(
  oystehr: Oystehr,
  params: Extract<UpdateBillingClaimEffectInput, { resourceType: 'Claim' }>,
  agent: ProvenanceAgent
): Promise<{ id: string | undefined }> {
  const claim = params.claim
    ? structuredClone(params.claim)
    : await fetchById<Claim>(oystehr, 'Claim', params.resourceId);
  const before = structuredClone(claim);
  const { fields } = params;
  const claimReference = `Claim/${params.resourceId}`;
  // Side-effect writes (e.g. re-pointing the attached coverage's payer) and their Provenances commit
  // in the same transaction as the claim update.
  const extraRequests: BatchInputRequest<FhirResource>[] = [];
  // Insurers a removal may promote: the prepared one plus any coverage this request attaches.
  const insurerByCoverageRef: InsurerByCoverageRef = new Map(params.promotableInsurers);

  if (fields.type) {
    claim.type = { coding: [getClaimTypeCoding(fields.type)] };
    const tags = [
      ...(claim.meta?.tag ?? []).filter((t) => t.system !== CODE_SYSTEM_CLAIM_TYPE),
      getClaimTypeCoding(fields.type),
    ];
    claim.meta ??= {};
    claim.meta.tag = tags;
  }

  if (fields.service) {
    claim.meta ??= {};
    claim.meta.tag = [
      ...(claim.meta.tag ?? []).filter((t) => t.system !== CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM),
      { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: fields.service },
    ];
  }

  if (fields.billingProvider) {
    const copy = await createCopy(oystehr, fields.billingProvider.type, fields.billingProvider.id);
    claim.provider = { reference: `${fields.billingProvider.type}/${copy.id}`, display: resourceDisplayName(copy) };
  }

  if (fields.renderingProvider) {
    const copy = await createCopy(oystehr, fields.renderingProvider.type, fields.renderingProvider.id);
    setClaimRenderingProviderCareTeam(claim, {
      reference: `${fields.renderingProvider.type}/${copy.id}`,
      display: resourceDisplayName(copy),
    });
  }

  if (fields.facilityId) {
    const copy = await createCopy(oystehr, 'Location', fields.facilityId);
    claim.facility = { reference: `Location/${copy.id}`, display: resourceDisplayName(copy) };
  }

  if (fields.coverageId) {
    const original = await fetchById<Coverage>(oystehr, 'Coverage', fields.coverageId);
    // Mirror the encounter path: copy the subscriber RelatedPerson so the policy holder is preserved.
    const subscriberRef = original.subscriber?.reference;
    const subscriber = subscriberRef?.startsWith('RelatedPerson/')
      ? await fetchById<RelatedPerson>(oystehr, 'RelatedPerson', subscriberRef.replace('RelatedPerson/', ''))
      : undefined;
    const { coverage: copy, subscriber: subscriberCopy } = buildClaimCoverageCopies({
      coverage: original,
      subscriber,
      patientReference: claim.patient?.reference,
    });
    if (subscriberCopy) {
      const createdSubscriber = await oystehr.fhir.create(subscriberCopy);
      copy.subscriber = { reference: `RelatedPerson/${createdSubscriber.id}` };
    }
    const created = await oystehr.fhir.create(copy);
    const payerRef = created.payor?.[0]?.reference;
    const display = payerRef ? payerDisplay((await resolvePayersByRef(oystehr, [payerRef])).get(payerRef)) : undefined;
    if (payerRef) insurerByCoverageRef.set(`Coverage/${created.id}`, { reference: payerRef, display });
    attachCoverageToClaim({
      claim,
      coverageReference: `Coverage/${created.id}`,
      type: fields.coverageType ?? 'primary',
      display,
      payerReference: payerRef,
    });
  }

  if (fields.removeCoverage) {
    let newInsurance = claim.insurance.filter(
      (ins) => ins.coverage.reference?.replace('Coverage/', '') !== fields.removeCoverage
    );
    if (!newInsurance.length) {
      // Make the claim self-pay; ensureClaimInsurance restores the no-coverage stub below.
      claim.insurance = [];
      delete claim.insurer;
    } else {
      newInsurance = newInsurance.map((ins, ind) => {
        ins.sequence = ind + 1;
        return ins;
      });
      const focalRemoved = !newInsurance.some((ins) => ins.focal);
      if (focalRemoved) {
        newInsurance[0].focal = true;
      }
      claim.insurance = newInsurance;
      if (focalRemoved) {
        // Claim.insurer names the focal payer: follow the coverage promoted to primary. A promoted
        // coverage with no payor has no insurer to name, so the removed payer must not linger.
        const promotedInsurer = insurerByCoverageRef.get(newInsurance[0].coverage.reference ?? '');
        if (promotedInsurer) claim.insurer = promotedInsurer;
        else delete claim.insurer;
      }
    }
  }

  if (fields.diagnoses) {
    const seen = new Set<string>();
    claim.diagnosis = fields.diagnoses
      .filter((dx) => {
        if (seen.has(dx.code)) return false;
        seen.add(dx.code);
        return true;
      })
      .map((dx, i) => ({
        sequence: i + 1,
        diagnosisCodeableConcept: { coding: [{ system: CODE_SYSTEM_ICD_10, code: dx.code, display: dx.display }] },
      }));
  }

  if (fields.serviceLines) {
    const diagnosisCount = claim.diagnosis?.length ?? 0;
    const hasRenderingProvider = (claim.careTeam ?? []).some((member) => member.sequence === 1);
    const informationSequenceByLine = new Map(claim.item?.map((item) => [item.sequence, item.informationSequence]));
    claim.item = fields.serviceLines.map((line, i) => ({
      sequence: i + 1,
      informationSequence: line.sequence ? informationSequenceByLine.get(line.sequence) : undefined,
      careTeamSequence: hasRenderingProvider ? [1] : undefined,
      diagnosisSequence: buildDiagnosisSequence(line.diagnosisPointers, diagnosisCount),
      productOrService: { coding: [{ system: CODE_SYSTEM_HL7_HCPCS, code: line.cptCode }] },
      modifier: line.modifiers?.length
        ? line.modifiers.map((m) => ({
            coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER, code: m }],
          }))
        : undefined,
      servicedPeriod: { start: line.serviceDate },
      locationCodeableConcept: line.placeOfService
        ? { coding: [{ system: CODE_SYSTEM_CMS_PLACE_OF_SERVICE, code: line.placeOfService }] }
        : undefined,
      net: { value: line.charges, currency: 'USD' },
      quantity: { value: line.units, unit: 'UN' },
      revenue: line.revenueCode ? codeableConcept(line.revenueCode, CODE_SYSTEM_NUBC_REVENUE) : undefined,
      detail: buildClaimItemDrugDetail(line.drug),
    }));
    const orderingProviders = fields.serviceLines.map((line) => line.orderingProvider);
    await assertOrderingProvidersExist(oystehr, orderingProviders);
    setClaimItemOrderingProviders(claim, orderingProviders);
    setClaimItemPriorAuthorizationNumbers(
      claim,
      fields.serviceLines.map((line) => line.priorAuthorizationNumber)
    );
    claim.total = { value: fields.serviceLines.reduce((sum, l) => sum + l.charges, 0), currency: 'USD' };
  } else if (fields.diagnoses) {
    // Diagnoses changed without lines: re-point items whose pointers no longer exist.
    const diagnosisCount = claim.diagnosis?.length ?? 0;
    claim.item = claim.item?.map((item) => ({
      ...item,
      diagnosisSequence: buildDiagnosisSequence(item.diagnosisSequence, diagnosisCount),
    }));
  }

  if (fields.serviceDate) {
    // Claim-level DOS edit: apply the one date to every line (matches Create Claim's one-DOS-per-claim model).
    claim.item = claim.item?.map((item) => ({
      ...item,
      servicedPeriod: { ...item.servicedPeriod, start: fields.serviceDate },
    }));
  }

  // Guarantee the Claim.insurance invariant regardless of which fields changed: keep the no-coverage
  // stub when there's no real coverage, and re-add it if a coverage was ever removed.
  claim.insurance = ensureClaimInsurance(claim.insurance);

  if (fields.payerId || fields.planType) {
    const payerOrg = fields.payerId ? await resolvePayerOrganization(oystehr, fields.payerId) : undefined;
    const payerReference = payerOrg ? buildPayorReference(payerOrg) : undefined;
    const display = payerOrg ? payerDisplay(payerOrg) : undefined;
    // A payer is only meaningful with a real coverage; a stub-only claim stays uninsured.
    if (payerReference && claimHasRealCoverage(claim.insurance)) claim.insurer = { reference: payerReference, display };
  }

  if (fields.medicareSecondaryReasonCode != null) {
    if (fields.medicareSecondaryReasonCode) {
      updateExtension(claim, {
        url: EXTENSION_CLAIM_MEDICARE_SECONDARY_CODE,
        valueString: fields.medicareSecondaryReasonCode,
      });
    } else {
      removeExtension(claim, EXTENSION_CLAIM_MEDICARE_SECONDARY_CODE);
    }
  }

  if (fields.nonInsurancePayer !== undefined) {
    if (fields.nonInsurancePayer) {
      const org = await fetchById<Organization>(oystehr, 'Organization', fields.nonInsurancePayer.id);
      if (!isNonInsuranceOrganization(org)) {
        throw INVALID_INPUT_ERROR('nonInsurancePayer must reference a non-insurance organization');
      }
      updateExtension(
        claim,
        claimNonInsurancePayerExtension({ reference: `Organization/${org.id}`, display: org.name })
      );
      applyClaimNonInsurancePayerTag(claim, fields.nonInsurancePayer.id);
    } else {
      removeExtension(claim, CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL);
      applyClaimNonInsurancePayerTag(claim, null);
    }
  }

  if (fields.billType != null) {
    if (fields.billType) {
      updateExtension(claim, {
        url: EXTENSION_CLAIM_FACILITY_TYPE_CODE,
        valueString: fields.billType.substring(1, 3),
      });
      updateExtension(claim, {
        url: EXTENSION_CLAIM_FREQUENCY_CODE,
        valueString: fields.billType.substring(3, 4),
      });
    } else {
      removeExtension(claim, EXTENSION_CLAIM_FACILITY_TYPE_CODE);
    }
  }

  if (fields.admissionType != null) {
    if (fields.admissionType) {
      updateExtension(claim, {
        url: EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
        valueString: fields.admissionType,
      });
    } else {
      removeExtension(claim, EXTENSION_CLAIM_ADMISSION_TYPE_CODE);
    }
  }

  if (fields.admissionSource != null) {
    if (fields.admissionSource) {
      updateExtension(claim, {
        url: EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
        valueString: fields.admissionSource,
      });
    } else {
      removeExtension(claim, EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE);
    }
  }

  if (fields.patientDischargeStatusCode != null) {
    if (fields.patientDischargeStatusCode) {
      updateExtension(claim, {
        url: EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
        valueString: fields.patientDischargeStatusCode,
      });
    } else {
      removeExtension(claim, EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS);
    }
  }

  if (fields.admissionDate && fields.dischargeDate) {
    claim.billablePeriod = { start: fields.admissionDate, end: fields.dischargeDate };
  }

  // Accident Info
  if (fields.accidentType != null) {
    CLAIM_ACCIDENT_TYPES.forEach((type) => {
      if (fields.accidentType?.includes(type)) {
        updateExtension(claim, {
          url: CLAIM_ACCIDENT_TYPE_EXTENSION_URLS[type as CLAIM_ACCIDENT_TYPE],
          valueBoolean: true,
        });
      } else {
        removeExtension(claim, CLAIM_ACCIDENT_TYPE_EXTENSION_URLS[type as CLAIM_ACCIDENT_TYPE]);
      }
    });
  }
  if (fields.accidentState != null) {
    if (fields.accidentState) {
      updateExtension(claim, {
        url: CLAIM_ACCIDENT_STATE_EXTENSION_URL,
        valueString: fields.accidentState,
      });
    } else {
      removeExtension(claim, CLAIM_ACCIDENT_STATE_EXTENSION_URL);
    }
  }
  if (fields.accidentDate != null) {
    if (fields.accidentDate) {
      updateClaimSupportingInfo(
        claim,
        CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
        'info',
        CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
        CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE,
        { timingDate: fields.accidentDate }
      );
    } else {
      removeClaimSupportingInfo(
        claim,
        CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
        'info',
        CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
        CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE
      );
    }
  }

  if (fields.priorAuthorizationNumber != null) setClaimPriorAuthorizationNumber(claim, fields.priorAuthorizationNumber);

  try {
    return await commitClaimResourceChange(oystehr, {
      resource: claim,
      before,
      agent,
      claimReference,
      postRequests: extraRequests,
      ifMatch: makeOptimisticLockIfMatchHeader(before),
    });
  } catch (error) {
    if (isVersionConflictError(error)) throw CLAIM_VERSION_CONFLICT_ERROR;
    throw error;
  }
}

async function createCopy(
  oystehr: Oystehr,
  resourceType: 'Practitioner' | 'Organization' | 'Location',
  resourceId: string
): Promise<FhirResource> {
  const original = await fetchById<Practitioner | Organization | Location>(oystehr, resourceType, resourceId);
  return oystehr.fhir.create(prepareWorkingCopy(original, resourceId));
}

function applyName(resource: Patient | Practitioner, firstName?: string, lastName?: string): void {
  const name: { use: 'official'; given?: string[]; family?: string } = { use: 'official' };
  if (firstName !== undefined) name.given = [firstName];
  if (lastName !== undefined) name.family = lastName;
  if (name.given || name.family) resource.name = [name];
}
