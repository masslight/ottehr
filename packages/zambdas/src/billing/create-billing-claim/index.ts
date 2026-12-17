import Oystehr, { BatchInputPostRequest, BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import {
  Claim,
  Coverage,
  FhirResource,
  Location,
  Organization,
  Patient,
  Person,
  Practitioner,
  ProvenanceAgent,
  RelatedPerson,
  Resource,
} from 'fhir/r4b';
import { getDefaultClaimSubmissionExtensions, setCoveragePlanType } from 'utils/lib/fhir/billing';
import { getResourcesFromBatchInlineRequests } from 'utils/lib/fhir/helpers';
import { getCandidPlanTypeCodeFromCoverage } from 'utils/lib/helpers/helpers';
import { InternalError } from 'utils/lib/helpers/oystehrApi';
import {
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
  CODE_SYSTEM_HL7_HCPCS,
  CODE_SYSTEM_ICD_10,
  CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER,
  CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
  CODE_SYSTEM_PROCESS_PRIORITY,
} from 'utils/lib/helpers/rcm/constants';
import { CreateBillingClaimInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import {
  ClaimStatusValues,
  claimStatusValuesToTags,
  withArStageInitialization,
} from 'utils/lib/types/data/billing/claim-status';
import { FHIR_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { claimProvenanceRequest, recordedNow, resolveClaimActor } from '../provenance';
import {
  addMissingCodedNpis,
  buildClaimItemDrugDetail,
  buildDiagnosisSequence,
  copyBillingPatientWithClinicalIds,
  createBillingClient,
  CURRENT_STATUS_TAG_SYSTEM,
  deriveClaimBillablePeriod,
  determineRulesEngineForClaim,
  ensureClaimInsurance,
  fetchExistingOrderingProviders,
  findRef,
  kickOffRulesEngine,
  payerDisplay,
  prepareWorkingCopy,
  resolvePayersByRef,
  resourceDisplayName,
  setClaimItemOrderingProviders,
} from '../shared';

type CreateClaimParams = ValidatedZambdaInput<typeof CreateBillingClaimInputSchema>;

type BillingFhirResource = Patient | Coverage | Practitioner | Organization | Location | RelatedPerson;

// A claim's billing and rendering providers can each be a Practitioner or an Organization.
type ClaimProvider = Practitioner | Organization;

let m2mToken: string;
const ZAMBDA_NAME = 'create-billing-claim';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(CreateBillingClaimInputSchema, input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const validatedInput = await complexValidation(oystehr, params, input.headers?.Authorization);
  const response = await performEffect(oystehr, params, validatedInput);
  return { statusCode: 200, body: JSON.stringify(response) };
});

interface OriginalResources {
  patient: Patient;
  coverage?: Coverage;
  coverageSubscriber?: RelatedPerson;
  renderingProvider?: ClaimProvider;
  facility?: Location;
  billingProvider?: ClaimProvider;
}

interface CreateClaimInput {
  agent: ProvenanceAgent;
  originals: OriginalResources;
  orderingProviders: Practitioner[];
  payerName: string | undefined;
}

async function complexValidation(
  oystehr: Oystehr,
  params: CreateClaimParams,
  authorizationHeader: string | undefined
): Promise<CreateClaimInput> {
  const [agentResult, originalsResult] = await Promise.allSettled([
    resolveClaimActor('caller', oystehr, authorizationHeader, params.secrets),
    (async () => {
      // before any working copies get created, so a bad ordering provider leaves nothing behind
      const orderingProviders = await fetchExistingOrderingProviders(
        oystehr,
        (params.serviceLines ?? []).map((line) => line.orderingProvider)
      );
      const originals = await readOriginals(oystehr, params);
      // Resolve the payer's display up front so the claim's references (and therefore its history
      // records) carry friendly names.
      const payerRef = originals.coverage?.payor?.[0]?.reference;
      const payerName = payerRef
        ? payerDisplay((await resolvePayersByRef(oystehr, [payerRef])).get(payerRef))
        : undefined;
      return {
        originals,
        orderingProviders,
        payerName,
      };
    })(),
  ]);
  return { agent: settledValueOrThrow(agentResult), ...settledValueOrThrow(originalsResult) };
}

async function performEffect(
  oystehr: Oystehr,
  params: CreateClaimParams,
  { agent, originals, orderingProviders, payerName }: CreateClaimInput
): Promise<{ claimId: string }> {
  await addMissingCodedNpis({
    oystehr,
    practitioners: orderingProviders,
  });
  const copies = await createWorkingCopies(oystehr, originals);

  if (copies.patient?.id) {
    await linkPatientCopyViaPerson(oystehr, params.patientId, copies.patient.id);
  }

  const claim = buildClaim(copies, params, payerName);

  // Create the claim and its creation Provenance atomically; the Provenance targets the claim's
  // urn:uuid, which the transaction resolves to the real Claim reference.
  const claimUrn = `urn:uuid:${randomUUID()}`;
  const provenance = claimProvenanceRequest({
    targetReference: claimUrn,
    claimReference: claimUrn,
    after: claim,
    agent,
    activity: 'create',
    recorded: recordedNow(),
  });
  const requests: BatchInputRequest<FhirResource>[] = [
    { method: 'POST', url: '/Claim', resource: claim, fullUrl: claimUrn },
    ...(provenance ? [provenance as BatchInputRequest<FhirResource>] : []),
  ];
  const tx = await oystehr.fhir.transaction<FhirResource>({ requests });
  const created = (tx.entry ?? []).map((e) => e.resource).find((r): r is Claim => r?.resourceType === 'Claim');
  if (!created?.id) throw InternalError;

  const engine = determineRulesEngineForClaim(created);
  if (engine) await kickOffRulesEngine(oystehr, engine, created.id, agent.who, params.secrets);

  return { claimId: created.id };
}

async function readOriginals(oystehr: Oystehr, params: CreateClaimParams): Promise<OriginalResources> {
  const rp = params.renderingProvider;
  const bp = params.billingProvider;

  const searches: string[] = [`/Patient?_id=${params.patientId}`];
  if (params.coverageId) searches.push(`/Coverage?_id=${params.coverageId}&_include=Coverage:subscriber`);
  if (rp) searches.push(`/${rp.type}?_id=${rp.id}`);
  if (params.facilityId) searches.push(`/Location?_id=${params.facilityId}`);
  if (bp) searches.push(`/${bp.type}?_id=${bp.id}`);

  const resources = await getResourcesFromBatchInlineRequests(oystehr, searches);

  const patient = findRef<Patient>(resources, `Patient/${params.patientId}`);
  if (!patient) throw FHIR_RESOURCE_NOT_FOUND('Patient');

  const coverage = findRef<Coverage>(resources, params.coverageId ? `Coverage/${params.coverageId}` : undefined);
  const subscriberRef = coverage?.subscriber?.reference;
  const coverageSubscriber = subscriberRef?.startsWith('RelatedPerson/')
    ? findRef<RelatedPerson>(resources, subscriberRef)
    : undefined;
  const renderingProvider = findRef<ClaimProvider>(resources, rp ? `${rp.type}/${rp.id}` : undefined);
  const facility = findRef<Location>(resources, params.facilityId ? `Location/${params.facilityId}` : undefined);
  const billingProvider = findRef<ClaimProvider>(resources, bp ? `${bp.type}/${bp.id}` : undefined);
  return { patient, coverage, coverageSubscriber, renderingProvider, facility, billingProvider };
}

export async function createWorkingCopies(oystehr: Oystehr, originals: OriginalResources): Promise<OriginalResources> {
  const requests: BatchInputPostRequest<BillingFhirResource>[] = [];
  const order: string[] = [];

  const patientUrn = `urn:uuid:${randomUUID()}`;
  const patientCopy = await copyBillingPatientWithClinicalIds({
    oystehr,
    patient: originals.patient,
    workingCopy: true,
  });
  requests.push({ method: 'POST', url: '/Patient', resource: patientCopy, fullUrl: patientUrn });
  order.push('patient');

  if (originals.coverage) {
    let copy = prepareWorkingCopy<Coverage>(originals.coverage, originals.coverage.id!);
    const planTypeCode = getCandidPlanTypeCodeFromCoverage(originals.coverage);
    if (planTypeCode) copy = setCoveragePlanType(copy, planTypeCode);
    copy.beneficiary = { reference: patientUrn };
    // Mirror the encounter path: copy the subscriber RelatedPerson so the policy holder is preserved on
    // the working copy. Self coverages have no separate subscriber and stay pointed at the patient.
    if (originals.coverageSubscriber) {
      const subscriberCopy = prepareWorkingCopy<RelatedPerson>(
        originals.coverageSubscriber,
        originals.coverageSubscriber.id!
      );
      const subscriberUrn = `urn:uuid:${randomUUID()}`;
      subscriberCopy.patient = { reference: patientUrn };
      requests.push({ method: 'POST', url: '/RelatedPerson', resource: subscriberCopy, fullUrl: subscriberUrn });
      order.push('coverageSubscriber');
      copy.subscriber = { reference: subscriberUrn };
    } else {
      copy.subscriber = { reference: patientUrn };
    }
    // payor is an Oystehr payer list URL kept from the original coverage
    requests.push({ method: 'POST', url: '/Coverage', resource: copy });
    order.push('coverage');
  }

  if (originals.renderingProvider) {
    const copy = prepareWorkingCopy<Practitioner | Organization>(
      originals.renderingProvider,
      originals.renderingProvider.id
    );
    requests.push({ method: 'POST', url: `/${copy.resourceType}`, resource: copy });
    order.push('renderingProvider');
  }
  if (originals.facility) {
    const copy = prepareWorkingCopy<Location>(originals.facility, originals.facility.id!);
    requests.push({ method: 'POST', url: '/Location', resource: copy });
    order.push('facility');
  }
  if (originals.billingProvider) {
    const copy = prepareWorkingCopy<Practitioner | Organization>(
      originals.billingProvider,
      originals.billingProvider.id
    );
    requests.push({ method: 'POST', url: `/${copy.resourceType}`, resource: copy });
    order.push('billingProvider');
  }

  const txResult = await oystehr.fhir.transaction<BillingFhirResource>({ requests });
  const entries = (txResult.entry ?? []).map((e) => e.resource).filter(Boolean) as Resource[];

  if (entries.length !== order.length) throw InternalError;

  const copies: Partial<OriginalResources> = {};
  for (let i = 0; i < order.length; i++) {
    const expected = requests[i].url.replace('/', '');
    if (entries[i].resourceType !== expected) throw InternalError;
    copies[order[i] as keyof OriginalResources] = entries[i] as any;
  }

  return { patient: originals.patient, ...copies } as OriginalResources;
}

function buildClaim(copies: OriginalResources, params: CreateClaimParams, payerName?: string): Claim {
  const serviceDate = params.serviceLines?.[0]?.serviceDate ?? new Date().toISOString().slice(0, 10);

  // Status indicators chosen at creation, with the AR stage's progress status auto-initialized.
  const statusTags = claimStatusValuesToTags(
    withArStageInitialization((params.statuses ?? {}) as Partial<ClaimStatusValues>)
  );

  const claim: Claim = {
    resourceType: 'Claim',
    status: 'draft',
    meta: { tag: [{ system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' }, ...statusTags] },
    type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: 'professional' }] },
    use: 'claim',
    created: serviceDate,
    patient: { reference: `Patient/${copies.patient.id}` },
    provider: copies.billingProvider?.id
      ? {
          reference: `${copies.billingProvider.resourceType}/${copies.billingProvider.id}`,
          display: resourceDisplayName(copies.billingProvider),
        }
      : { display: 'Unknown' },
    priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
    // Constant RCM attributes the Oystehr "Submit Claim" endpoint requires; other extensions layer on top.
    extension: getDefaultClaimSubmissionExtensions(),
    insurance: [],
    diagnosis: [],
    item: [],
  };

  // A purely self-pay claim has no coverage; ensureClaimInsurance inserts the no-coverage stub so the
  // Claim stays valid (insurance is 1..*). Only set insurer when there's a real coverage to bill.
  const realInsurance = copies.coverage?.id
    ? [{ sequence: 1, focal: true, coverage: { reference: `Coverage/${copies.coverage.id}`, display: payerName } }]
    : [];
  claim.insurance = ensureClaimInsurance(realInsurance);
  const payerRef = copies.coverage?.payor?.[0]?.reference;
  if (payerRef && copies.coverage?.id) claim.insurer = { reference: payerRef, display: payerName };
  if (copies.facility?.id) {
    claim.facility = { reference: `Location/${copies.facility.id}`, display: resourceDisplayName(copies.facility) };
  }

  if (copies.renderingProvider?.id) {
    claim.careTeam = [
      {
        sequence: 1,
        provider: {
          reference: `${copies.renderingProvider.resourceType}/${copies.renderingProvider.id}`,
          display: resourceDisplayName(copies.renderingProvider),
        },
        role: {
          coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: '82' }],
        },
      },
      {
        sequence: 2,
        provider: {
          reference: `${copies.renderingProvider.resourceType}/${copies.renderingProvider.id}`,
          display: resourceDisplayName(copies.renderingProvider),
        },
        role: {
          coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: '71' }],
        },
      },
    ];
  }

  if (params.diagnoses?.length) {
    const uniqueDiagnoses = new Set<string>();
    claim.diagnosis = params.diagnoses
      .filter((dx) => {
        if (uniqueDiagnoses.has(dx.code)) return false;
        uniqueDiagnoses.add(dx.code);
        return true;
      })
      .map((dx, i) => ({
        sequence: i + 1,
        diagnosisCodeableConcept: {
          coding: [{ system: CODE_SYSTEM_ICD_10, code: dx.code, display: dx.display }],
        },
      }));
  }

  if (params.serviceLines?.length) {
    const diagnosisCount = claim.diagnosis?.length ?? 0;
    claim.item = params.serviceLines.map((line, i) => ({
      sequence: i + 1,
      careTeamSequence: copies.renderingProvider ? [1] : undefined,
      diagnosisSequence: buildDiagnosisSequence(line.diagnosisPointers, diagnosisCount),
      productOrService: {
        coding: [{ system: CODE_SYSTEM_HL7_HCPCS, code: line.cptCode }],
      },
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
      detail: buildClaimItemDrugDetail(line.drug),
    }));
    setClaimItemOrderingProviders(
      claim,
      params.serviceLines.map((line) => line.orderingProvider)
    );
    claim.total = { value: params.serviceLines.reduce((sum, l) => sum + l.charges, 0), currency: 'USD' };
  }

  claim.billablePeriod = deriveClaimBillablePeriod(claim.item);

  return claim;
}

async function linkPatientCopyViaPerson(
  oystehr: Oystehr,
  originalPatientId: string,
  copyPatientId: string
): Promise<void> {
  const result = await oystehr.fhir.search<Person>({
    resourceType: 'Person',
    params: [{ name: 'link', value: `Patient/${originalPatientId}` }],
  });
  const existing = result.unbundle()[0];

  if (existing?.id) {
    const alreadyLinked = existing.link?.some((l) => l.target?.reference === `Patient/${copyPatientId}`);
    if (!alreadyLinked) {
      await oystehr.fhir.patch({
        resourceType: 'Person',
        id: existing.id,
        operations: [{ op: 'add', path: '/link/-', value: { target: { reference: `Patient/${copyPatientId}` } } }],
      });
    }
  } else {
    await oystehr.fhir.create<Person>({
      resourceType: 'Person',
      link: [
        { target: { reference: `Patient/${originalPatientId}` } },
        { target: { reference: `Patient/${copyPatientId}` } },
      ],
    });
  }
}
